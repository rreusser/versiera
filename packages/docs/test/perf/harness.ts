/**
 * What the browser perf scripts share (ticket 2251): their command-line
 * options for the browser, launching it with the probe installed, the
 * record of where a result was measured, and CPU profiles through the
 * DevTools protocol. `perf-gestures.ts` and `perf-conditional.ts` use it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from 'playwright';
import { CHROMIUM_ARGS, buildSite, defineName } from '../site.js';
import { installProbe, type ProbeInfo } from './probe.js';
import { fmt, profiledMs, topFunctions, type CpuProfile } from './stats.js';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Built unminified, so a CPU profile names functions. */
export const PERF_SITE_DIR = join(docsDir, 'test-output', 'perf-site');
/** The image test's page size, so the plot is the same size. */
export const VIEWPORT = { width: 1280, height: 900 };

/**
 * Flags for a hardware GPU, replacing the SwiftShader ones. The developer
 * features flag turns off Chrome's 100 µs rounding of GPU timestamps and
 * fills in `adapter.info`; Linux needs Vulkan turned on for WebGPU.
 */
export const GPU_CHROMIUM_ARGS = [
  '--enable-unsafe-webgpu',
  '--enable-webgpu-developer-features',
  '--ignore-gpu-blocklist',
  ...(platform() === 'linux' ? ['--enable-features=Vulkan'] : []),
];

export interface BrowserOptions {
  headed: boolean;
  gpu: boolean;
  /** A Playwright channel (`chrome`, `chrome-beta`, `msedge`) instead of its Chromium. */
  channel: string | undefined;
  noTimestamps: boolean;
  cpuProfileDir: string | undefined;
  noBuild: boolean;
  /** The page's device pixel ratio (`--dpr`): the canvas is this many device px per CSS px. */
  dpr: number;
  args: string[];
}

/**
 * The options every browser perf script takes. `valued` gets the flags
 * that take a value. `defaultDpr` is the pixel ratio without `--dpr`.
 */
export function browserOptions(
  argv: readonly string[],
  valued: Set<string>,
  defaultDpr = 1
): BrowserOptions {
  const flag = (name: string): string | undefined => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  valued.add('--cpu-profile');
  valued.add('--channel');
  valued.add('--dpr');
  const dpr = Number(flag('--dpr') ?? defaultDpr);
  const gpu = argv.includes('--gpu');
  return {
    headed: argv.includes('--headed'),
    gpu,
    // Playwright's default, the headless shell, falls back to SwiftShader.
    channel: flag('--channel') ?? (gpu ? 'chromium' : undefined),
    noTimestamps: argv.includes('--no-timestamps'),
    cpuProfileDir: flag('--cpu-profile'),
    noBuild: argv.includes('--no-build'),
    dpr: Number.isFinite(dpr) && dpr > 0 ? dpr : defaultDpr,
    args: gpu ? GPU_CHROMIUM_ARGS : CHROMIUM_ARGS,
  };
}

export async function ensureSite(o: BrowserOptions): Promise<void> {
  if (!o.noBuild || !existsSync(join(PERF_SITE_DIR, 'index.html'))) {
    console.log('building the site (unminified)…');
    await buildSite(PERF_SITE_DIR, { readable: true });
  }
}

export async function launch(
  o: BrowserOptions
): Promise<{ browser: Browser; context: BrowserContext }> {
  const browser = await chromium.launch({
    args: o.args,
    headless: !o.headed,
    ...(o.channel ? { channel: o.channel } : {}),
  });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: o.dpr });
  await defineName(context);
  await context.addInitScript(installProbe, { noTimestamps: o.noTimestamps });
  return { browser, context };
}

/** The commit, with `+dirty` when the tree has changes. */
export function commit(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const dirty =
      execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
        encoding: 'utf8',
      }).trim() !== '';
    return dirty ? `${head}+dirty` : head;
  } catch {
    return 'unknown';
  }
}

export interface PageEnvironment {
  probe: ProbeInfo;
  canvas: { width: number; height: number; dpr: number } | null;
  /** From the median of 60 idle animation frames. */
  refreshHz: number;
  crossOriginIsolated: boolean;
  /** `performance.now()`'s finest step seen, in ms. */
  nowStepMs: number;
}

/** Read on a page whose plot has drawn. */
export async function pageEnvironment(page: Page): Promise<PageEnvironment> {
  return page.evaluate(async () => {
    const w = window as unknown as { __probe: { info: ProbeInfo } };
    const canvas = document.querySelector('.viewer canvas');
    const deltas: number[] = [];
    let last = 0;
    await new Promise<void>(resolve => {
      const tick = (t: number) => {
        if (last > 0) deltas.push(t - last);
        last = t;
        if (deltas.length >= 60) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    deltas.sort((a, b) => a - b);
    const frame = deltas[deltas.length >> 1];
    let step = Infinity;
    for (let i = 0; i < 200; i++) {
      const a = performance.now();
      let b = performance.now();
      while (b === a) b = performance.now();
      step = Math.min(step, b - a);
    }
    return {
      probe: { ...w.__probe.info },
      canvas:
        canvas instanceof HTMLCanvasElement
          ? { width: canvas.width, height: canvas.height, dpr: devicePixelRatio }
          : null,
      refreshHz: frame > 0 ? 1000 / frame : NaN,
      crossOriginIsolated: self.crossOriginIsolated,
      nowStepMs: step,
    };
  });
}

/** The meta record of a result file, and the lines that print it. */
export function describeEnvironment(
  browser: Browser,
  o: BrowserOptions,
  env: PageEnvironment | null,
  extra: Record<string, unknown>
): { meta: Record<string, unknown>; lines: string[] } {
  const meta: Record<string, unknown> = {
    date: new Date().toISOString(),
    commit: commit(),
    browser: `${o.channel ?? 'chromium'} ${browser.version()}`,
    headed: o.headed,
    chromiumArgs: o.args.join(' '),
    os: `${platform()} ${release()}`,
    cpus: `${cpus().length} × ${cpus()[0]?.model ?? '?'}`,
    adapter: env?.probe.adapter ?? null,
    gpuTimeSource: env?.probe.gpuTimeSource ?? 'none',
    adapterHasTimestampQuery: env?.probe.adapterHasTimestampQuery ?? false,
    canvas: env?.canvas ?? null,
    refreshHz: env ? Math.round(env.refreshHz * 10) / 10 : null,
    crossOriginIsolated: env?.crossOriginIsolated ?? false,
    nowStepMs: env?.nowStepMs ?? null,
    cpuProfile: o.cpuProfileDir !== undefined,
    ...extra,
  };
  const a = env?.probe.adapter;
  const lines = [
    `commit ${meta.commit}; ${meta.browser}${o.headed ? ', headed' : ', headless'}; ${meta.os}; ${meta.cpus}`,
    `adapter ${a ? Object.values(a).filter(Boolean).join(' / ') || '(no info)' : 'none'}; ` +
      `canvas ${env?.canvas ? `${env.canvas.width}×${env.canvas.height} device px (dpr ${env.canvas.dpr})` : '?'}; ` +
      `refresh ${env ? fmt(env.refreshHz) : '?'} Hz`,
    `GPU time from ${meta.gpuTimeSource}` +
      (env?.probe.adapterHasTimestampQuery ? '' : ' (the adapter has no timestamp-query)') +
      `; performance.now() step ${env ? fmt(env.nowStepMs * 1000, 0) : '?'} µs` +
      (env?.crossOriginIsolated ? ' (cross-origin isolated)' : ''),
    `flags: ${meta.chromiumArgs}`,
  ];
  return { meta, lines };
}

/** The GPU timer's resolution, once timestamps were read. */
export function timerLine(info: ProbeInfo): string {
  if (info.gpuTimeSource !== 'timestamp-query') {
    return `GPU timer: none; GPU time is submit → onSubmittedWorkDone (an upper bound, includes queueing)`;
  }
  if (info.timestampCount === 0) return 'GPU timer: no timestamps read';
  return (
    `GPU timer: ${info.timestampCount} timestamps, every one a multiple of ${info.timestampUnitNs ?? '?'} ns; ` +
    `finest step between empty passes ${info.timestampStepNs ?? '?'} ns; ` +
    (info.timestampsQuantized
      ? 'rounded to 100 µs (start Chrome with --enable-webgpu-developer-features)'
      : 'not rounded to 100 µs')
  );
}

// ── CPU profiles ───────────────────────────────────────────────────────

/**
 * Sample every 100 µs on the page's main thread. A stage run in the plot's
 * worker is not in it: the stages table times those (`<kind> (worker)`).
 */
export async function startProfile(page: Page): Promise<CDPSession> {
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 100 });
  await session.send('Profiler.start');
  return session;
}

/** Stop, write `<dir>/<name>.cpuprofile`, and return the lines naming the top functions. */
export async function stopProfile(
  session: CDPSession,
  dir: string,
  name: string
): Promise<string[]> {
  const { profile } = (await session.send('Profiler.stop')) as unknown as { profile: CpuProfile };
  await session.detach();
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name.replace(/[^\w.-]+/g, '_')}.cpuprofile`);
  writeFileSync(file, JSON.stringify(profile));
  const total = profiledMs(profile);
  const lines = [`    cpu profile ${file}: ${fmt(total)} ms busy; top self time:`];
  for (const f of topFunctions(profile, 12)) {
    lines.push(
      `      ${fmt(f.selfMs).padStart(8)} ms ${fmt((100 * f.selfMs) / total).padStart(5)}%  ${f.name}${f.where ? `  ${f.where}` : ''}`
    );
  }
  return lines;
}
