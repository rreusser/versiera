/**
 * The shader side of line dashes (ticket 0671), shared by the line
 * renderer (`data-lines.ts`) and the shapes (`shapes.ts`).
 *
 * The pattern is a uniform (`dashUniforms`, from the visible lengths
 * `declarative/dash.ts`'s `dashLengths` gives): the
 * shader's uniform struct holds `dash: vec4f` (period in device pixels,
 * 0 for solid; dash count) and `dashes: array<vec4f, 4>` (the dashes'
 * (start, end) pairs along the center line). A solid line and a dashed
 * one are the same module and pipeline: changing the pattern is a
 * uniform write.
 */

/** Dashes the shader holds: 4 × vec4f of (start, end) pairs. */
export const MAX_DASHES = 8;

/** The uniform layout's dash fields (`uniform-layout.ts`). */
export const DASH_FIELDS = {
  /** Period (device px, 0 solid), length count (ticket 0671), and what its user adds. */
  dash: 'vec4f',
  /** The pattern: `MAX_DASHES` pairs, device px. */
  dashes: { array: 'vec4f', count: MAX_DASHES / 2 },
} as const;

/**
 * `dashGap(s, stretch)`: the distance along the line, device pixels,
 * from arc length `s` to the nearest dash of the pattern in uniform `u`,
 * 0 inside one. `stretch` scales the pattern (a closed outline fits a
 * whole number of periods into its perimeter); 1 for none. Only call it
 * when `u.dash.x > 0`.
 */
export const DASH_WGSL = /* wgsl */ `
fn dashGap(s: f32, stretch: f32) -> f32 {
  let period = u.dash.x;
  let q = s / stretch;
  let m = q - period * floor(q / period);
  var g = 1e30;
  let n = min(u32(u.dash.y), ${MAX_DASHES}u);
  for (var i = 0u; i < n; i++) {
    let v = u.dashes[i / 2u];
    let ab = select(v.xy, v.zw, (i & 1u) == 1u);
    // The dash, and its copies a period either side (the pattern wraps).
    let d0 = max(max(ab.x - m, m - ab.y), 0.0);
    let d1 = max(max(ab.x + period - m, m - ab.y - period), 0.0);
    let d2 = max(max(ab.x - period - m, m - ab.y + period), 0.0);
    g = min(g, min(d0, min(d1, d2)));
  }
  return g * stretch;
}
`;

/** Write a pattern into `target`, whose layout has `DASH_FIELDS` at `at`. */
export function writeDash(
  target: Float32Array,
  at: { readonly dash: number; readonly dashes: number },
  dash: { period: number; count: number; intervals: Float32Array }
): void {
  target.set([dash.period, dash.count, 0, 0], at.dash);
  target.set(dash.intervals, at.dashes);
}

/** The pattern as the shader reads it. */
export interface DashUniforms {
  /** One period, device pixels; 0 is solid. */
  period: number;
  /** Dashes in `intervals`. */
  count: number;
  /**
   * `MAX_DASHES` (start, end) pairs, device pixels from the period's
   * start, along the center line: a fragment is in a dash when its
   * distance along the line to one, combined with its distance across,
   * is within half the width (round ends).
   */
  intervals: Float32Array;
}

/**
 * The shader's pattern for visible `lengths` (`dashLengths`) on a line
 * `lineWidth` CSS pixels wide, at `dpr` device pixels per CSS pixel. Each
 * dash's center-line segment is its visible length less the width (its
 * round ends), centered in its slot, and never shorter than 0: a dot.
 */
export function dashUniforms(
  lengths: readonly number[],
  lineWidth: number,
  dpr: number
): DashUniforms {
  const intervals = new Float32Array(2 * MAX_DASHES);
  const period = lengths.reduce((a, b) => a + b, 0);
  if (lengths.length < 2 || !(period > 0)) return { period: 0, count: 0, intervals };
  const w = Math.max(0, lineWidth);
  let t = 0;
  let count = 0;
  for (let i = 0; i + 1 < lengths.length && count < MAX_DASHES; i += 2) {
    const on = lengths[i];
    const end = Math.min(on, w) / 2;
    intervals[2 * count] = (t + end) * dpr;
    intervals[2 * count + 1] = (t + on - end) * dpr;
    count++;
    t += on + lengths[i + 1];
  }
  return { period: period * dpr, count, intervals };
}
