/**
 * Lookup-table stages (`cpu-bake-1d`, ticket 0059): a function of one axis
 * tabulated over a window around the view, for a GPU stage to read.
 */

import { viewAxisOf, type SlotId, type StageId } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import type { BakedRecord, BakeOutput, StageRecord } from './outputs.js';
import type { KernelOf, RunContext, StageOf, StageResult, StageRunner } from './stage-runner.js';
import type { ViewRanges } from './view-ranges.js';

/**
 * Lookup-table samples per CSS pixel of the plot along the bake's axis
 * (ticket 0059): about one per device pixel on a 2× display, so linear
 * interpolation between them is below what a pixel shows.
 */
export const BAKE_SAMPLES_PER_PX = 2;

/** The baked window is this many visible widths, centered on the view (as a curve's). */
export const BAKE_WINDOW_FACTOR = 3;

/** Re-bake once the visible width shrinks below the baked one divided by this. */
export const BAKE_ZOOM_FACTOR = 2;

/** Samples per table at least, and at most (WebGPU's guaranteed `maxTextureDimension1D`). */
export const BAKE_MIN_RESOLUTION = 64;

export const BAKE_MAX_RESOLUTION = 8192;

/**
 * The value a field's shader reads from a table at `v`: the CPU mirror of
 * codegen's WGSL sampler (`bakeSampler`), in 32-bit arithmetic, for tests
 * and for anyone who wants the GPU's number without a GPU. WGSL's division
 * and `mix` are not exactly rounded, so a GPU may differ in the last bits
 * of the interpolation weight (measured on Apple silicon: 1.8e-5 at most
 * on a table whose slope reaches 3; ticket 0059).
 */
export function sampleBake(bake: Pick<BakeOutput, 'window' | 'values'>, v: number): number {
  const f = Math.fround;
  const n = bake.values.length;
  const lo = f(bake.window[0]);
  const hi = f(bake.window[1]);
  const t = Math.min(1, Math.max(0, f(f(f(v) - lo) / f(hi - lo))));
  const s = f(t * (n - 1));
  const i = Math.min(n - 2, Math.max(0, Math.floor(s)));
  const a = bake.values[i];
  const b = bake.values[i + 1];
  const w = f(s - i);
  // WGSL's mix(a, b, w) = a * (1 - w) + b * w.
  return f(f(a * f(1 - w)) + f(b * w));
}

type BakeStage = StageOf<'cpu-bake-1d'>;
type SampleKernel = KernelOf<'sample'>;

export class BakeRunner implements StageRunner<BakeStage, SampleKernel> {
  /** What each table was last baked for. */
  private readonly baked = new Map<StageId, BakedRecord>();

  constructor(private readonly ctx: RunContext) {}

  run(stage: BakeStage, kernel: SampleKernel, view: ViewRanges): StageResult | undefined {
    const u = this.ctx.slots.values;
    const axis = this.axisOf(stage);
    const range = view.ranges[axis];
    if (!range) return undefined;
    const n = bakeResolution(stage, view, axis);
    const window = bakeWindow(range, view.pixels?.[axis] !== undefined);
    const f = kernel.run;
    const values = new Float32Array(n);
    const step = (window[1] - window[0]) / (n - 1);
    for (let k = 0; k < n; k++) {
      values[k] = f(k === n - 1 ? window[1] : window[0] + k * step, u);
    }
    this.baked.set(stage.id, {
      window,
      width: range[1] - range[0],
      n,
      reads: this.readsKey(stage.reads),
    });
    return { bake: { cellId: stage.cellId, axis: stage.axis, window, values } };
  }

  outgrown(stage: BakeStage, view: ViewRanges): boolean {
    const axis = this.axisOf(stage);
    const range = view.ranges[axis];
    if (!range) return false;
    const last = this.baked.get(stage.id);
    const [lo, hi] = range;
    return (
      !last ||
      !(lo >= last.window[0] && hi <= last.window[1]) ||
      hi - lo < last.width / BAKE_ZOOM_FACTOR ||
      bakeResolution(stage, view, axis) !== last.n ||
      this.readsKey(stage.reads) !== last.reads
    );
  }

  /** The range the table covers, which the stage that reads it needs as uniforms. */
  window(id: StageId): readonly [number, number] | undefined {
    return this.baked.get(id)?.window;
  }

  record(id: StageId): StageRecord {
    const baked = this.baked.get(id);
    return baked ? { baked } : {};
  }

  adopt(id: StageId, { baked }: StageRecord): void {
    if (baked) this.baked.set(id, baked);
    else this.baked.delete(id);
  }

  /** The view axis in the bake's screen direction (D33 §2). */
  private axisOf(stage: BakeStage): SymbolId {
    return viewAxisOf(stage, this.ctx.plan, stage.axis);
  }

  private readsKey(reads: readonly SlotId[]): string {
    const { values, offsets } = this.ctx.slots;
    return reads
      .map(r => {
        const o = offsets[r];
        return this.ctx.slots.isComplex(r) ? `${values[o]},${values[o + 1]}` : `${values[o]}`;
      })
      .join(';');
  }
}

/**
 * A table's sample count (ticket 0059): `BAKE_SAMPLES_PER_PX` per pixel
 * across the window, clamped; the stage's own resolution without pixels.
 */
function bakeResolution(
  stage: BakeStage,
  view: ViewRanges,
  /** The view axis in the bake's screen direction (D33 §2). */
  axis: SymbolId
): number {
  const px = view.pixels?.[axis];
  if (px === undefined) return Math.max(2, stage.output.resolution);
  return Math.min(
    BAKE_MAX_RESOLUTION,
    Math.max(BAKE_MIN_RESOLUTION, Math.ceil(px * BAKE_WINDOW_FACTOR * BAKE_SAMPLES_PER_PX))
  );
}

/** The baked range: `BAKE_WINDOW_FACTOR` visible widths with pixels, the view without. */
function bakeWindow(range: readonly [number, number], windowed: boolean): [number, number] {
  if (!windowed) return [range[0], range[1]];
  const c = (range[0] + range[1]) / 2;
  const h = ((range[1] - range[0]) / 2) * BAKE_WINDOW_FACTOR;
  return [c - h, c + h];
}
