/**
 * The perf harness's numbers, outside the browser (ticket 2251): summary
 * statistics, the saved result file, the comparison of two of them, and
 * the top functions of a CPU profile. Pure functions, unit-tested in
 * `perf.test.ts`.
 */

export const median = (xs: readonly number[]): number => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The `p` quantile (nearest rank), finite values only. */
export const pct = (xs: readonly number[], p: number): number => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

export const fmt = (v: number, digits = 1): string =>
  Number.isFinite(v) ? v.toFixed(digits) : '–';

// ── The result file ────────────────────────────────────────────────────

/** One number measured once per run. */
export interface Metric {
  unit: string;
  /** One value per measured run; NaN where the run had none. */
  runs: number[];
}

export interface ResultFile {
  version: 1;
  /** Where and how it was measured: commit, browser, adapter, canvas, refresh, flags. */
  meta: Record<string, unknown>;
  /** By key, `<scenario> / <gesture or call> / <number>`. */
  metrics: Record<string, Metric>;
  /** Every sample, for a closer look; the compare reads `metrics` only. */
  raw: unknown;
}

/** Collects one value per run for each metric key. */
export class MetricTable {
  readonly metrics: Record<string, Metric> = {};
  constructor(private readonly runs: number) {}
  set(key: string, run: number, value: number, unit = 'ms'): void {
    const m = (this.metrics[key] ??= { unit, runs: new Array(this.runs).fill(NaN) });
    m.runs[run] = value;
  }
}

// ── Compare ────────────────────────────────────────────────────────────

export interface Comparison {
  key: string;
  unit: string;
  a: number;
  b: number;
  /** b − a. */
  delta: number;
  /** The larger of the two files' ranges across runs (max − min). */
  spread: number;
  verdict: 'noise' | 'higher' | 'lower' | 'only in A' | 'only in B';
}

const range = (xs: readonly number[]): number => {
  const f = xs.filter(Number.isFinite);
  return f.length === 0 ? NaN : Math.max(...f) - Math.min(...f);
};

/**
 * Each metric's median in A and in B. A difference no larger than the
 * spread (the wider of the two files' ranges across runs) is noise: one
 * file alone already moves that much from run to run.
 */
export function compareResults(a: ResultFile, b: ResultFile): Comparison[] {
  const keys = [...new Set([...Object.keys(a.metrics), ...Object.keys(b.metrics)])];
  const out: Comparison[] = [];
  for (const key of keys) {
    const ma = a.metrics[key];
    const mb = b.metrics[key];
    const va = ma ? median(ma.runs) : NaN;
    const vb = mb ? median(mb.runs) : NaN;
    const unit = (ma ?? mb).unit;
    if (!Number.isFinite(va) && !Number.isFinite(vb)) continue;
    if (!Number.isFinite(va) || !Number.isFinite(vb)) {
      out.push({
        key,
        unit,
        a: va,
        b: vb,
        delta: NaN,
        spread: NaN,
        verdict: Number.isFinite(va) ? 'only in A' : 'only in B',
      });
      continue;
    }
    const spread = Math.max(range(ma.runs), range(mb.runs));
    const delta = vb - va;
    out.push({
      key,
      unit,
      a: va,
      b: vb,
      delta,
      spread,
      verdict: Math.abs(delta) <= spread ? 'noise' : delta > 0 ? 'higher' : 'lower',
    });
  }
  return out;
}

/** The meta fields that should match for a comparison to mean anything. */
export const MACHINE_FIELDS = [
  'adapter',
  'browser',
  'chromiumArgs',
  'canvas',
  'refreshHz',
  'cpus',
  'gpuTimeSource',
  // The Node benchmarks (ticket 2253).
  'node',
];

// ── CPU profiles ───────────────────────────────────────────────────────

/** The parts of a DevTools `.cpuprofile` this reads. */
export interface CpuProfile {
  nodes: {
    id: number;
    callFrame: {
      functionName: string;
      url: string;
      lineNumber: number;
      columnNumber: number;
      scriptId?: string | number;
    };
  }[];
  samples?: number[];
  timeDeltas?: number[];
}

export interface FunctionTime {
  name: string;
  /** `file:line` (1-based); `no URL, script N:line` for generated code; empty for the engine's own entries. */
  where: string;
  selfMs: number;
}

/**
 * Self time by function, most first. A sample's time is the interval to
 * the next sample (as DevTools counts it); `(idle)` is left out.
 */
export function topFunctions(profile: CpuProfile, limit = 15): FunctionTime[] {
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  const self = new Map<string, FunctionTime>();
  for (let i = 0; i < samples.length; i++) {
    const node = byId.get(samples[i]);
    if (!node) continue;
    const us = deltas[i + 1] ?? 0;
    const f = node.callFrame;
    const name = f.functionName || '(anonymous)';
    if (name === '(idle)') continue;
    const file = f.url ? f.url.slice(f.url.lastIndexOf('/') + 1) : '';
    // A script with no URL is code made by `new Function` (the compiled
    // expressions) or a script the harness evaluated.
    const where = file
      ? `${file}:${f.lineNumber + 1}`
      : f.scriptId !== undefined && String(f.scriptId) !== '0'
        ? `no URL, script ${f.scriptId}:${f.lineNumber + 1}`
        : '';
    const key = `${name}\u0000${where}`;
    const entry = self.get(key) ?? { name, where, selfMs: 0 };
    entry.selfMs += us / 1000;
    self.set(key, entry);
  }
  return [...self.values()].sort((a, b) => b.selfMs - a.selfMs).slice(0, limit);
}

/** Milliseconds the profile covers, without `(idle)`. */
export function profiledMs(profile: CpuProfile): number {
  const idle = new Set(
    profile.nodes.filter(n => n.callFrame.functionName === '(idle)').map(n => n.id)
  );
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  let us = 0;
  for (let i = 0; i < samples.length; i++) if (!idle.has(samples[i])) us += deltas[i + 1] ?? 0;
  return us / 1000;
}

// ── Bytes ──────────────────────────────────────────────────────────────

export const bytes = (n: number): string =>
  !Number.isFinite(n)
    ? '–'
    : n >= 1 << 20
      ? `${(n / (1 << 20)).toFixed(1)} MiB`
      : n >= 1 << 10
        ? `${(n / (1 << 10)).toFixed(1)} KiB`
        : `${Math.round(n)} B`;
