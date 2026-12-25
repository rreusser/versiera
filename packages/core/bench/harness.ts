/**
 * The Node benchmark runner (ticket 2253, epic 2250): warm up, repeat,
 * report each benchmark's median and spread across runs, and write the
 * result file that ticket 2251's compare reads
 * (`npm run perf:compare --workspace=packages/docs -- a.json b.json`).
 *
 * It times from outside: a benchmark calls the packages' exported
 * functions; nothing in the library is there to be measured. Used by
 * `bench/main.ts` (math) and `packages/docs/test/bench-planning.ts`.
 *
 * A run of a benchmark is `n` iterations, each timed alone, and its value
 * is their median. `n` is fixed after the warm-up so a run takes about
 * `--min-time`. Runs are interleaved: run 1 of every benchmark, then run
 * 2, so a slow minute on the machine touches all of them.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { join } from 'node:path';

export interface Benchmark<S = unknown> {
  /** `<group> / <subject> / <what>`: the result file's metric key. */
  name: string;
  /** Untimed, before every iteration; its value is passed to `fn`. */
  setup?: () => S;
  /** The timed call. Its return value is kept, so the call is not optimized away. */
  fn: (state: S) => unknown;
  /** Printed only with `--all` (still measured and saved). */
  detail?: boolean;
}

/**
 * A row that is the sum of other benchmarks: each run's value is the sum
 * of theirs. Reported only when every one of them ran.
 */
export interface Total {
  name: string;
  of: readonly string[];
}

export interface BenchOptions {
  /** A benchmark runs when its name contains one of these (all when empty). */
  words: string[];
  runs: number;
  warmup: number;
  /** About how long one run of one benchmark takes, in ms. */
  minMs: number;
  json?: string;
  all: boolean;
  list: boolean;
}

export const USAGE = `options:
  words            only the benchmarks whose name contains one
  --runs N         measured runs (default 5)
  --warmup N       unrecorded runs first (default 1)
  --min-time MS    about how long one run of one benchmark takes (default %MIN%)
  --json FILE      save the result for perf:compare
  --all            print every benchmark, not only the summary rows
  --list           list the benchmarks and exit`;

export function parseOptions(argv: readonly string[], defaults: { minMs: number }): BenchOptions {
  const o: BenchOptions = {
    words: [],
    runs: 5,
    warmup: 1,
    minMs: defaults.minMs,
    all: false,
    list: false,
  };
  const number = (flag: string, v: string | undefined, min: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw new Error(`${flag} takes a number ≥ ${min}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--runs') o.runs = number(a, argv[++i], 1);
    else if (a === '--warmup') o.warmup = number(a, argv[++i], 0);
    else if (a === '--min-time') o.minMs = number(a, argv[++i], 0);
    else if (a === '--json') o.json = argv[++i];
    else if (a === '--all') o.all = true;
    else if (a === '--list') o.list = true;
    else if (a === '--help' || a === '-h') {
      console.log(USAGE.replace('%MIN%', String(defaults.minMs)));
      process.exit(0);
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}\n${USAGE}`);
    else o.words.push(a);
  }
  return o;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A duration for a person: µs below 1 ms. */
export const time = (ms: number): string =>
  !Number.isFinite(ms)
    ? '–'
    : Math.abs(ms) < 1
      ? `${(ms * 1000).toFixed(1)} µs`
      : Math.abs(ms) < 100
        ? `${ms.toFixed(2)} ms`
        : `${ms.toFixed(0)} ms`;

/** The commit, with `+dirty` when the tree has changes (as the browser harness records it). */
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

/**
 * The packages whose `src` has a file newer than their `dist`: a
 * benchmark imports `dist`, so it would time the code before the edit.
 */
export function staleBuilds(packageDirs: readonly string[]): string[] {
  const newest = (dir: string, skip?: (f: string) => boolean): number => {
    let t = 0;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) t = Math.max(t, newest(p, skip));
      else if (!skip?.(e.name)) t = Math.max(t, statSync(p).mtimeMs);
    }
    return t;
  };
  return packageDirs.filter(dir => {
    try {
      return newest(join(dir, 'src'), f => f.includes('.test.')) > newest(join(dir, 'dist'));
    } catch {
      return true; // no dist
    }
  });
}

interface RunStats {
  median: number;
  min: number;
  max: number;
  mean: number;
}

interface Measured {
  bench: Benchmark;
  iterations: number;
  runs: RunStats[];
}

let sink: unknown;

// `--list | head` closes the pipe early: stop quietly.
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

function runOnce(b: Benchmark, n: number): RunStats {
  const times = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const state = b.setup?.();
    const t0 = performance.now();
    sink = b.fn(state);
    times[i] = performance.now() - t0;
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const t of times) {
    sum += t;
    min = Math.min(min, t);
    max = Math.max(max, t);
  }
  return { median: median(times), min, max, mean: sum / n };
}

/** How many iterations make a run of about `minMs`, from one timed call after the warm-up. */
function iterationsFor(b: Benchmark, warm: RunStats | undefined, minMs: number): number {
  const per = warm?.median ?? runOnce(b, 1).median;
  return Math.max(1, Math.min(100_000, Math.ceil(minMs / Math.max(per, 1e-4))));
}

/**
 * Run `benches` (filtered by `options.words`), print each one's median
 * and spread, and write `options.json` when given. `meta` adds to the
 * file's `meta` (what was measured, on what).
 */
export function runBenchmarks(
  title: string,
  benches: readonly Benchmark[],
  options: BenchOptions,
  meta: Record<string, unknown> = {},
  totals: readonly Total[] = []
): void {
  // A word that names a total chooses every benchmark the total sums.
  const named = (name: string) =>
    options.words.length === 0 || options.words.some(w => name.includes(w));
  const summed = new Set(totals.filter(t => named(t.name)).flatMap(t => t.of));
  const chosen = benches.filter(b => named(b.name) || summed.has(b.name));
  if (options.list) {
    for (const b of chosen) console.log(b.name);
    return;
  }
  if (chosen.length === 0) {
    console.error(`no benchmark matches ${options.words.join(', ')}; --list lists them`);
    process.exitCode = 1;
    return;
  }
  const fullMeta = {
    tool: title,
    date: new Date().toISOString(),
    commit: commit(),
    node: process.version,
    os: `${platform()} ${release()}`,
    cpus: `${cpus().length} × ${cpus()[0]?.model ?? '?'}`,
    runs: options.runs,
    warmup: options.warmup,
    minMs: options.minMs,
    ...(options.words.length > 0 ? { filter: options.words } : {}),
    ...meta,
  };
  console.log(
    `${title}: commit ${fullMeta.commit}; node ${fullMeta.node}; ${fullMeta.os}; ${fullMeta.cpus}`
  );
  console.log(
    `${chosen.length} benchmarks, ${options.warmup} warm-up + ${options.runs} runs each, about ${options.minMs} ms a run`
  );

  const warm = new Map<Benchmark, RunStats>();
  for (let w = 0; w < options.warmup; w++) {
    for (const b of chosen) warm.set(b, runOnce(b, iterationsFor(b, warm.get(b), options.minMs)));
  }
  const measured: Measured[] = chosen.map(b => ({
    bench: b,
    iterations: iterationsFor(b, warm.get(b), options.minMs),
    runs: [],
  }));
  for (let r = 0; r < options.runs; r++) {
    for (const m of measured) m.runs.push(runOnce(m.bench, m.iterations));
  }
  void sink;

  const byName = new Map(measured.map(m => [m.bench.name, m]));
  const rows: { name: string; values: number[]; iterations?: number; detail?: boolean }[] = [];
  for (const t of totals) {
    const parts = t.of.map(n => byName.get(n));
    if (parts.some(p => p === undefined)) continue;
    const values = Array.from({ length: options.runs }, (_, r) =>
      parts.reduce((s, p) => s + p!.runs[r].median, 0)
    );
    rows.push({ name: t.name, values });
  }
  for (const m of measured) {
    rows.push({
      name: m.bench.name,
      values: m.runs.map(r => r.median),
      iterations: m.iterations,
      detail: m.bench.detail,
    });
  }

  const width = Math.max(...rows.map(r => r.name.length));
  let hidden = 0;
  for (const m of rows) {
    if (m.detail && !options.all) {
      hidden++;
      continue;
    }
    const values = m.values;
    const med = median(values);
    const spread = Math.max(...values) - Math.min(...values);
    const pct = med > 0 ? ` (${((100 * spread) / med).toFixed(0)}%)` : '';
    console.log(
      `${m.name.padEnd(width)}  median ${time(med).padStart(10)}  spread ${time(spread).padStart(10)}${pct.padEnd(7)} ` +
        (m.iterations === undefined ? 'sum' : `${m.iterations} × ${options.runs}`)
    );
  }
  if (hidden > 0) console.log(`(${hidden} more rows; --all prints them, --json saves them)`);

  if (options.json) {
    const metrics: Record<string, { unit: string; runs: number[] }> = {};
    const raw: Record<string, { iterations: number; runs: RunStats[] }> = {};
    for (const r of rows) metrics[r.name] = { unit: 'ms', runs: r.values };
    for (const m of measured) raw[m.bench.name] = { iterations: m.iterations, runs: m.runs };
    writeFileSync(options.json, JSON.stringify({ version: 1, meta: fullMeta, metrics, raw }));
    console.log(`wrote ${options.json}`);
  }
}
