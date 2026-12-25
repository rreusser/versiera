/**
 * A field's color range fitted on the GPU (tickets 0074, 0433), shared
 * by the real scalar field and a complex field's fitted color (ticket 1314).
 *
 * **The pass** (`rangeFitWgsl`, one pipeline dispatched twice):
 *
 * 1. *The scan* (ticket 2588), 16 × 16 workgroups a value, each a tile of
 *    the visible data rectangle: 256 samples, so 65536 over the view, and
 *    then the tile's least and greatest followed down to a thousandth of a
 *    pixel where they are the least or greatest around them. A peak
 *    narrower than the samples settles at its height; a pole goes on
 *    growing, and is marked so.
 * 2. *The fit*, one workgroup a value: 1024 samples on a 32×32 grid, sorted
 *    (bitonic, in workgroup memory). The range is the scan's least and
 *    greatest. An end with a pole is the 1024 samples' instead, or, where
 *    those stretch it far past their bulk (`1 / (x * y)`), their 1st or
 *    99th percentile.
 *
 * Non-finite samples, and samples the caller says are hidden, are left
 * out. The range goes to a storage buffer, `(lo, hi, count,
 * percentile)`; a draw reads it from there, so it never waits on a
 * readback and is never a frame behind.
 *
 * **When it runs** (`RangeFit`). A change to the data (a slider) refits
 * with the next frame drawn, in its `view` call before the draw (ticket
 * 2726): values set more often than the plot draws, as a page's own
 * animation loop sets them while a frame waits for the GPU, fit once,
 * not once each. A pan or zoom holds the range and refits `SETTLE_MS`
 * after the view stops (`Settle`, ticket 0433); the first fit, before
 * any range exists, runs with the first frame. A listener may hear the range on the CPU
 * (the scalar field's legend labels, ticket 0334): the buffer is copied
 * to a staging buffer and mapped, one map at a time.
 *
 * **The buffer**: each value's 16 bytes; then each value's again as
 * measured, before `finish` widens a flat one (ticket 2588); then the
 * scan's tiles, the pass's own.
 *
 * **Several values** (ticket 1314): with `count`, one workgroup per value
 * in the fit, each writing its 16 bytes, and with `copies` the
 * numbers are copied into another buffer (a field's uniform struct) in
 * the same submission, so the draw that reads them is never a frame
 * behind either.
 */

import { Settle } from '../settle.js';

export const RANGE_SAMPLES_PER_SIDE = 32;
const SAMPLES = RANGE_SAMPLES_PER_SIDE * RANGE_SAMPLES_PER_SIDE;
const THREADS = 256;
/** The scan's tiles along each side of the view, and their samples along each side. */
const TILES = 16;
const TILE_SIDE = 16;

/** The range buffer's bytes for `count` values (see "The buffer" above). */
const bufferBytes = (count: number): number => 16 * count * (2 + TILES * TILES);

/** `GPUMapMode.READ`, without needing the global (tests run without WebGPU). */
const MAP_READ = 1;

export interface RangeFitWgslOptions {
  /** WGSL expressions for the visible data rectangle's corners. */
  dataLo: string;
  dataHi: string;
  /**
   * The name of `fn (p: vec2f) -> vec2f`: the value at `p` (x) and
   * whether it is shown (y > 0.5); a hidden sample does not shape the fit.
   */
  sample: string;
  /**
   * The `var<storage, read_write> …: array<vec4f>` the range is written
   * to, the buffer `RangeFit` makes: fit `j` at `out[j]`.
   */
  out: string;
  /**
   * Several values, one workgroup each (ticket 1314): `1` to `MAX_RANGE_FITS`. With it
   * `sample` is `fn (j: u32, p: vec2f) -> vec2f`, the value of fit `j` at
   * `p` and whether it is shown, `j` the workgroup's `x`, and `finish`
   * is required. Without it the pass is the one-value form, unchanged.
   */
  count?: number;
  /**
   * With `count`: the name of `fn (j: u32, lo: f32, hi: f32, n: u32) ->
   * vec2f`, the numbers fit `j`'s slots take from its range (math's
   * `fitRangeWgsl`). `out[j]` is `(finish(j, lo, hi, n), n, percentile)`;
   * with no sample shown, `finish(j, 0, 1, 0)`.
   */
  finish?: string;
}

/**
 * The most values one range pass fits: `MAX_FITS` in math (4, ticket
 * 1982), and one more for a scalar field's own value, which places its
 * contour levels under a color expression (ticket 1316).
 */
export const MAX_RANGE_FITS = 5;

/**
 * The range pass's entry point `rangeMain` and its workgroup memory, for
 * a module that declares the sample function, the data rectangle and
 * the output buffer.
 */
export function rangeFitWgsl(o: RangeFitWgslOptions): string {
  // Several values (ticket 1314): one workgroup per fit, `j` its index.
  const many = o.count !== undefined;
  const count = o.count ?? 1;
  const side = RANGE_SAMPLES_PER_SIDE;
  /** The last step: the range, or the fit's numbers from it with `finish`. */
  const write = (lo: string, hi: string, n: string, percentile: string): string =>
    `${o.out}[j + ${count}u] = vec4f(${lo}, ${hi}, ${n === '0u' ? '0.0' : 'f32(n)'}, ${percentile});\n` +
    (many
      ? `    ${o.out}[j] = vec4f(${o.finish}(j, ${lo}, ${hi}, ${n}), ${o.out}[j + ${count}u].zw);`
      : `    ${o.out}[j] = ${o.out}[j + ${count}u];`);
  return /* wgsl */ `
const RF_N: u32 = ${SAMPLES}u;
const RF_PER: u32 = ${SAMPLES / THREADS}u;
// Non-finite samples sort to the end as this sentinel.
const RF_BIG: f32 = 3.0e38;
const RF_TILES: u32 = ${TILES}u;
const RF_SIDE: u32 = ${TILE_SIDE}u;

var<workgroup> rf_vals: array<f32, ${SAMPLES}>;
var<workgroup> rf_finite: array<u32, ${THREADS}>;
var<workgroup> rf_best: vec3f;
var<workgroup> rf_go: u32;

// The value at p times s, or the sentinel where it is hidden or not finite.
fn rf_at(j: u32, p: vec2f, s: f32) -> f32 {
  let v = ${many ? `${o.sample}(j, p)` : `${o.sample}(p)`};
  // NaN fails every comparison, so it takes the sentinel too.
  if (abs(v.x) < RF_BIG && v.y > 0.5) { return s * v.x; }
  return RF_BIG;
}

// The two dispatches are told apart by their shape: the scan's has rows.
@compute @workgroup_size(${THREADS})
fn rangeMain(
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wg: vec3u,
  @builtin(num_workgroups) groups: vec3u,
) {
  if (groups.y > 1u) { rf_scan(li, wg); } else { rf_fit(li, wg.x); }
}

// One tile of the view: its least and greatest value, and whether each
// goes on growing as a pole does: (lo, hi, lo's, hi's), lo above hi where
// nothing is shown.
fn rf_scan(li: u32, wg: vec3u) {
  let j = wg.z;
  let dLo = ${o.dataLo};
  let dHi = ${o.dataHi};
  let spacing = (dHi - dLo) / f32(RF_TILES * RF_SIDE);
  let first = dLo + (vec2f(wg.xy * RF_SIDE) + 0.5) * spacing;
  let cell = vec2f(f32(li % RF_SIDE), f32(li / RF_SIDE));
  let here = rf_at(j, first + cell * spacing, 1.0);
  var found = vec4f(RF_BIG, -RF_BIG, 0.0, 0.0);
  for (var end = 0; end < 2; end++) {
    // The least of s times the value: the greatest with s = -1.
    let s = select(-1.0, 1.0, end == 0);
    rf_vals[li] = select(RF_BIG, s * here, here < RF_BIG);
    workgroupBarrier();
    if (li == 0u) {
      var least = vec3f(0.0, 0.0, RF_BIG);
      for (var i = 0u; i < ${THREADS}u; i++) {
        if (rf_vals[i] < least.z) { least = vec3f(f32(i % RF_SIDE), f32(i / RF_SIDE), rf_vals[i]); }
      }
      rf_best = vec3f(first + least.xy * spacing, least.z);
    }
    var best = workgroupUniformLoad(&rf_best);
    let start = best.z;
    // Followed only from a sample with none less around it, which another
    // tile would follow, and not from a plateau.
    if (li < 8u && start < RF_BIG) {
      let k = li + select(0u, 1u, li > 3u);
      let p = best.xy + (vec2f(f32(k % 3u), f32(k / 3u)) - 1.0) * spacing;
      let inside = all(p > dLo) && all(p < dHi);
      rf_vals[li] = RF_BIG;
      if (inside) { rf_vals[li] = rf_at(j, p, s); }
    }
    workgroupBarrier();
    if (li == 0u) {
      var less = false;
      var more = false;
      for (var i = 0u; i < 8u; i++) {
        less = less || rf_vals[i] < start;
        more = more || rf_vals[i] > start;
      }
      rf_go = select(0u, 1u, start < RF_BIG && more && !less);
    }
    let go = workgroupUniformLoad(&rf_go) == 1u;
    // Four grids of the same 256 points, each around the last one's least.
    var before = start;
    var reach = 1.0;
    for (var round = 0; round < 4; round++) {
      let p = clamp(best.xy + ((cell + 0.5) / (0.5 * f32(RF_SIDE)) - 1.0) * reach * spacing, dLo, dHi);
      if (go) { rf_vals[li] = rf_at(j, p, s); }
      workgroupBarrier();
      if (li == 0u && go) {
        var least = best;
        for (var i = 0u; i < ${THREADS}u; i++) {
          if (rf_vals[i] < least.z) {
            let c = vec2f(f32(i % RF_SIDE), f32(i / RF_SIDE));
            least = vec3f(clamp(best.xy + ((c + 0.5) / (0.5 * f32(RF_SIDE)) - 1.0) * reach * spacing, dLo, dHi), rf_vals[i]);
          }
        }
        rf_best = least;
      }
      before = best.z;
      best = workgroupUniformLoad(&rf_best);
      reach = reach * 0.15;
    }
    // A peak has settled by the last grid. A pole, or a logarithm's, gains
    // as much from it as from the others.
    let grows = go && before - best.z > 0.08 * (start - best.z) + 1e-5 * abs(best.z);
    if (start < RF_BIG) {
      if (end == 0) {
        found.x = best.z;
        found.z = select(0.0, 1.0, grows);
      } else {
        found.y = -best.z;
        found.w = select(0.0, 1.0, grows);
      }
    }
  }
  if (li == 0u) { ${o.out}[${2 * count}u + (j * RF_TILES + wg.y) * RF_TILES + wg.x] = found; }
}

fn rf_fit(li: u32, j: u32) {
  var count = 0u;
  for (var k = 0u; k < RF_PER; k++) {
    let i = li * RF_PER + k;
    let cell = vec2f(f32(i % ${side}u), f32(i / ${side}u));
    let v = rf_at(j, mix(${o.dataLo}, ${o.dataHi}, (cell + 0.5) / ${side}.0), 1.0);
    if (v < RF_BIG) { count++; }
    rf_vals[i] = v;
  }
  rf_finite[li] = count;
  workgroupBarrier();

  // Bitonic sort, ascending. Each pair (i, i ^ j) is swapped by the
  // thread that owns its lower index.
  for (var size = 2u; size <= RF_N; size = size << 1u) {
    for (var j = size >> 1u; j > 0u; j = j >> 1u) {
      for (var k = 0u; k < RF_PER; k++) {
        let i = li * RF_PER + k;
        let l = i ^ j;
        if (l > i) {
          let a = rf_vals[i];
          let b = rf_vals[l];
          let up = (i & size) == 0u;
          if ((a > b) == up) {
            rf_vals[i] = b;
            rf_vals[l] = a;
          }
        }
      }
      workgroupBarrier();
    }
  }

  if (li == 0u) {
    var scan = vec4f(RF_BIG, -RF_BIG, 0.0, 0.0);
    for (var i = 0u; i < RF_TILES * RF_TILES; i++) {
      let tile = ${o.out}[${2 * count}u + j * RF_TILES * RF_TILES + i];
      scan = vec4f(min(scan.x, tile.x), max(scan.yzw, tile.yzw));
    }
    var n = 0u;
    for (var t = 0u; t < ${THREADS}u; t++) { n += rf_finite[t]; }
    if (n == 0u && scan.x > scan.y) {
      ${write('0.0', '1.0', '0u', '0.0')}
      return;
    }
    var lo = scan.x;
    var hi = scan.y;
    var percentile = 0.0;
    if (n > 0u) {
      lo = min(lo, rf_vals[0]);
      hi = max(hi, rf_vals[n - 1u]);
      let poles = scan.zw > vec2f(0.5);
      if (any(poles)) {
        let coarse = vec2f(rf_vals[0], rf_vals[n - 1u]);
        let last = f32(n - 1u);
        let bulk = vec2f(rf_vals[u32(floor(0.01 * last))], rf_vals[u32(ceil(0.99 * last))]);
        // A pole stretches min..max far past the bulk of the values: that
        // end is the 1st or 99th percentile instead.
        let far = coarse.y - coarse.x > 4.0 * (bulk.y - bulk.x);
        percentile = select(0.0, 1.0, far);
        let ends = select(coarse, bulk, far);
        lo = select(lo, ends.x, poles.x);
        hi = select(hi, ends.y, poles.y);
      }
    } else {
      n = 1u;
    }
    ${write('lo', 'hi', 'n', 'percentile')}
  }
}
`;
}

export interface RangeFitOptions {
  device: GPUDevice;
  /** Labels the buffers and command encoders: `<label>-range`, … */
  label: string;
  /**
   * Record the pass's pipeline and bind groups on `pass`, or return
   * false when there is nothing to fit (no pipeline yet, or no auto
   * range): then nothing is dispatched and the next fit is a first one.
   */
  encode: (pass: GPUComputePassEncoder) => boolean;
  /**
   * Called when the view has settled and a held range is due for its
   * refit: the caller asks for a frame, whose `view` call refits it.
   */
  onRefit?: () => void;
  /** Quiet time before a held range is refitted, ms (default `SETTLE_MS`). */
  settleMs?: number;
  /**
   * How many values one pass fits, one workgroup each (ticket 1314): 1 to
   * `MAX_RANGE_FITS`, default 1. The buffer holds 16 bytes per value.
   */
  count?: number;
  /**
   * Where the fitted numbers go, read at each fit (ticket 1314): a target
   * buffer and `[sourceByte, targetByte]` pairs, each a 4-byte copy from
   * the range buffer, encoded after the pass in its command encoder; or
   * nothing. So a fitted number reaches a uniform struct with no readback:
   * the struct is written first (`writeBuffer`), the copies land over it,
   * then the frame draws.
   */
  copies?: () => RangeFitCopies | undefined;
}

/** The copies of fitted numbers into another buffer (`RangeFitOptions.copies`). */
export interface RangeFitCopies {
  target: GPUBuffer;
  pairs: readonly (readonly [number, number])[];
}

/** Hears a fitted range, and the one value of a flat field (ticket 2588). */
export type RangeListener = (fit: [number, number], flat?: number) => void;

export class RangeFit {
  /** The fitted ranges, each `vec4f(lo, hi, count, percentile)`, first in the buffer the draw binds. */
  readonly buffer: GPUBuffer;
  private readonly device: GPUDevice;
  private readonly label: string;
  private readonly encode: (pass: GPUComputePassEncoder) => boolean;
  private readonly count: number;
  private readonly copies: (() => RangeFitCopies | undefined) | undefined;
  private readonly settle: Settle;
  /** Whether a range pass has been submitted: before one the buffer holds zeros. */
  private fitted = false;
  /** The data rectangle the range was last fitted to, or is waiting to be. */
  private dataRect: readonly number[] | null = null;
  private listener: RangeListener | null = null;
  /** Which value the listener hears (ticket 1316): its 16 bytes start at `16 * entry`. */
  private entry = 0;
  private staging: GPUBuffer | null = null;
  private mapping = false;
  private stale = false;
  /** Whether the data changed since the last fit: the next `view` fits (ticket 2726). */
  private due = false;
  private destroyed = false;

  constructor(options: RangeFitOptions) {
    this.device = options.device;
    this.label = options.label;
    this.encode = options.encode;
    this.count = Math.min(Math.max(Math.round(options.count ?? 1), 1), MAX_RANGE_FITS);
    this.copies = options.copies;
    const onRefit = options.onRefit;
    this.settle = new Settle(() => {
      if (!this.destroyed) onRefit?.();
    }, options.settleMs);
    this.buffer = this.device.createBuffer({
      label: `${this.label}-range`,
      size: bufferBytes(this.count),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
  }

  /** Whether a view change is waiting to refit the range (ticket 0433). */
  get pending(): boolean {
    return this.settle.pending;
  }

  /**
   * Whether the range will change without a new input (ticket 0525): a
   * refit waiting for the view to settle, or a readback in flight whose
   * listener has not heard it yet.
   */
  get busy(): boolean {
    return this.due || this.settle.pending || this.mapping || this.stale;
  }

  /** Make a held refit due now; the next `view` runs it. Tests use it. */
  settleNow(): void {
    this.settle.flush();
  }

  /**
   * The view's data rectangle `[x0, y0, x1, y1]`, every frame, before
   * the frame draws: with no range yet, or data changed since the last
   * fit (`refit`), it fits now, to this view; otherwise a moved view holds
   * the refit until it settles, and an unmoved one runs a held refit
   * that is due.
   */
  view(data: readonly number[]): void {
    const old = this.dataRect;
    this.dataRect = data;
    if (!this.fitted || this.due) {
      this.due = false;
      this.settle.cancel();
      this.fit();
    } else if (!old || data.some((v, i) => v !== old[i])) this.settle.poke();
    else if (this.settle.take()) this.fit();
  }

  /**
   * The data changed: fit with the next frame drawn (its `view`), which
   * also covers a held view refit. Not at once: a value set many times
   * before a frame draws would fit each time, and every fit is GPU work
   * that the waiting frame then queues behind (ticket 2726).
   */
  refit(): void {
    this.settle.cancel();
    this.due = true;
  }

  /** Fit with the next frame only if no range exists yet (a write that follows the view, not the data). */
  fitIfNone(): void {
    if (!this.fitted) this.refit();
  }

  /**
   * Hear the fitted range (`[lo, hi]`, before fixed ends and centering)
   * after every range pass, asynchronously. `null` stops the readback.
   * With several values, `entry` is the one heard (ticket 1316; default
   * the first), its first two numbers. `flat` is the value where every
   * sample is the same one, which `[lo, hi]` is widened around.
   */
  setListener(listener: RangeListener | null, entry = 0): void {
    this.listener = listener;
    this.entry = Math.min(Math.max(Math.round(entry), 0), this.count - 1);
    if (listener) this.read();
  }

  /** Submit the range pass; queue order puts it before the next frame. */
  private fit(): void {
    if (this.destroyed) return;
    const encoder = this.device.createCommandEncoder({ label: `${this.label}-range` });
    const pass = encoder.beginComputePass();
    const ok = this.encode(pass);
    if (ok) {
      pass.dispatchWorkgroups(TILES, TILES, this.count);
      pass.dispatchWorkgroups(this.count);
    }
    pass.end();
    if (!ok) {
      this.fitted = false;
      return;
    }
    this.encodeCopies(encoder);
    this.device.queue.submit([encoder.finish()]);
    this.fitted = true;
    if (this.listener) this.read();
  }

  /**
   * Copy the last fit's numbers into the target again, with no pass
   * (ticket 1314): after the target was written over (a user-uniform
   * upload puts the evaluator's start values back in the fit slots).
   * Nothing before the first fit, which copies them itself.
   */
  recopy(): void {
    if (this.destroyed || !this.fitted || !this.copies) return;
    const encoder = this.device.createCommandEncoder({ label: `${this.label}-range-copies` });
    if (this.encodeCopies(encoder)) this.device.queue.submit([encoder.finish()]);
  }

  /** Whether a fit has been submitted: before one the buffer holds zeros. */
  get hasFit(): boolean {
    return this.fitted;
  }

  /** The copies into the target, on `encoder`; whether there were any. */
  private encodeCopies(encoder: GPUCommandEncoder): boolean {
    const copies = this.copies?.();
    if (!copies || copies.pairs.length === 0) return false;
    for (const [from, to] of copies.pairs) {
      encoder.copyBufferToBuffer(this.buffer, from, copies.target, to, 4);
    }
    return true;
  }

  /**
   * Copy the range to the staging buffer and map it. One map at a time:
   * a pass while one is in flight marks it stale, and the copy is made
   * again when it lands, so the listener always ends on the last fit.
   */
  private read(): void {
    if (this.destroyed || !this.fitted) return;
    if (this.mapping) {
      this.stale = true;
      return;
    }
    const staging = (this.staging ??= this.device.createBuffer({
      label: `${this.label}-range-readback`,
      size: 32,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }));
    const encoder = this.device.createCommandEncoder({ label: `${this.label}-range-readback` });
    encoder.copyBufferToBuffer(this.buffer, 16 * this.entry, staging, 0, 16);
    encoder.copyBufferToBuffer(this.buffer, 16 * (this.count + this.entry), staging, 16, 16);
    this.device.queue.submit([encoder.finish()]);
    this.mapping = true;
    this.stale = false;
    Promise.resolve(staging.mapAsync(MAP_READ)).then(
      () => {
        this.mapping = false;
        if (this.destroyed) return;
        const v = new Float32Array(staging.getMappedRange(0, 32).slice(0));
        staging.unmap();
        if (this.stale) this.read();
        const lo = v[0];
        const hi = v[1];
        const flat = v[6] > 0 && v[4] === v[5] ? v[4] : undefined;
        if (Number.isFinite(lo) && Number.isFinite(hi)) this.listener?.([lo, hi], flat);
      },
      () => {
        this.mapping = false;
      }
    );
  }

  /**
   * The last fit's `[lo, hi]` of every value, read back once (D65 F7):
   * for a reader who asks, where the listener hears each fit. Null before
   * the first fit, and where the buffer went away meanwhile. A flat
   * value's is itself twice, not the range it is widened to (ticket 2588).
   */
  async readOnce(): Promise<[number, number][] | null> {
    if (this.destroyed || !this.fitted) return null;
    const size = 32 * this.count;
    const label = `${this.label}-range-once`;
    const staging = this.device.createBuffer({
      label,
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    try {
      const encoder = this.device.createCommandEncoder({ label });
      encoder.copyBufferToBuffer(this.buffer, 0, staging, 0, size);
      this.device.queue.submit([encoder.finish()]);
      await staging.mapAsync(MAP_READ);
      const v = new Float32Array(staging.getMappedRange(0, size).slice(0));
      staging.unmap();
      return Array.from({ length: this.count }, (_, j) => {
        const raw = 4 * (this.count + j);
        const at = v[raw + 2] > 0 && v[raw] === v[raw + 1] ? raw : 4 * j;
        return [v[at], v[at + 1]];
      });
    } catch {
      return null;
    } finally {
      staging.destroy();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.settle.cancel();
    this.listener = null;
    // A buffer being mapped is unmapped by destroy; the pending map rejects.
    this.staging?.destroy();
    this.buffer.destroy();
  }
}
