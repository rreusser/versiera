/**
 * A grid whose lines fade in and out with zoom (ticket 1412,
 * the style's `grid-fade`): the weighting of the domain coloring's adaptive
 * lines (D37 §3, `render/webgpu/adaptive-lines.ts`), computed on the CPU
 * per family of lines instead of per pixel.
 *
 * Families. The lines sit on a nested chain of steps, `base · {1, 2, 10,
 * 20, 100, …}` (and the same below 1 for the automatic grid: …, 0.1,
 * 0.2, 1, 2, …): each step is ×2 then ×5 the one before. The chain is the
 * 1-2-5 ladder without its 5s, because a family fading in must add lines
 * between the ones already drawn, never move them: multiples of 2 hold
 * every multiple of 10, multiples of 5 do not hold the multiples of 2. A
 * fixed `grid-step-x` or `grid-step-y` (ticket 1386) is the chain's base and its
 * finest step, so its thinning fades too; the automatic grid's base is 1.
 *
 * Octaves. A family's opacity is a function of its on-screen spacing
 * alone: 0 up to `FADE_START_PX`, rising linearly in log2 of the spacing
 * to 1 when the spacing has doubled, which is `MIN_STEP_PX`, the room a
 * label needs (ticket 1386). So it is continuous in the zoom and reaches
 * 0 and 1 one octave apart, as `al_octaves`' blend does. A line belongs to
 * the coarsest family it is a multiple of (0 to all of them), and takes
 * that family's opacity: the line at 10 stays opaque while the 2s fade.
 * Tick marks and labels take their line's opacity.
 *
 * Minor lines (`grid.minor`) are the same chain shown in the minor style
 * from a spacing of `2 · FADE_START_PX / subdivisions` (so 5 subdivisions
 * show the 2s between opaque 10s), faded out as the same line fades in as
 * a major one: a minor line's opacity is its family's minor fade times
 * (1 − its major opacity), so a line is never drawn twice at full strength.
 *
 * Everything here is pure; `axes-renderer.ts` draws the result, one line
 * renderer per opacity (at most one fading family per axis, as the
 * chain's ratios are at least 2).
 */

import {
  MIN_STEP_PX,
  formatPiMultiple,
  ladderPrecision,
  piFraction,
  stepPrecision,
  type LabelRoom,
  type TickResult,
} from './ticks.js';

/** The on-screen spacing, CSS px, at which a family starts to show; it is opaque at twice this. */
export const FADE_START_PX = MIN_STEP_PX / 2;

/** Most lines one family set may draw per axis; past this the view is degenerate. */
const MAX_FADE_LINES = 4000;

/**
 * A family's opacity at an on-screen spacing of `spacingPx`: 0 up to
 * `startPx`, then log2(spacing / start), reaching 1 at twice `startPx`
 * (one octave). An infinite spacing (the line at 0) is 1, NaN is 0.
 */
export function fadeOpacity(spacingPx: number, startPx: number = FADE_START_PX): number {
  if (!(spacingPx > startPx)) return 0;
  return Math.min(1, Math.log2(spacingPx / startPx));
}

/** The minor style's opacity at a spacing: its own fade in, times the major fade's complement. */
export function minorFadeOpacity(
  spacingPx: number,
  subdivisions: number,
  startPx: number = FADE_START_PX
): number {
  const minorStart = (2 * startPx) / Math.max(1, subdivisions);
  return fadeOpacity(spacingPx, minorStart) * (1 - fadeOpacity(spacingPx, startPx));
}

/** The ratio from chain level `i` to level `i + 1`: ×2 from an even level, ×5 from an odd one. */
const ratioAfter = (i: number): number => (i % 2 === 0 ? 2 : 5);

/** Chain level `i` as `[m, e]`: the step is `base · m · 10^e`, m 1 or 2. */
function levelParts(i: number): [number, number] {
  const e = Math.floor(i / 2);
  return [i - 2 * e === 0 ? 1 : 2, e];
}

/** Chain level `i`'s step: `base · {1, 2}[i mod 2] · 10^floor(i / 2)`. */
export function chainStep(base: number, i: number): number {
  const [m, e] = levelParts(i);
  return e < 0 ? (base * m) / 10 ** -e : base * m * 10 ** e;
}

/** `k` times level `i`'s step, dividing by a power of ten rather than multiplying by its inverse. */
function chainMultiple(base: number, i: number, k: number): number {
  if (k === 0) return 0;
  const [m, e] = levelParts(i);
  return e < 0 ? (base * m * k) / 10 ** -e : base * m * k * 10 ** e;
}

/** Lines of one fade, in data coordinates along an axis. */
export interface FadeLines {
  /** Positions, ascending. Only lines whose opacity is above 0. */
  values: number[];
  /** Each line's opacity, in (0, 1]. */
  opacity: number[];
  /** The finest chain level drawn, and its step. */
  level: number;
  step: number;
}

/**
 * The lines of the chain on `base` within `range`, for an axis with
 * `pxPerUnit` CSS px per data unit, each with `opacityOf` its family's
 * spacing (the family being the coarsest level the line is a multiple
 * of). `minLevel` is the finest level allowed: 0 for a fixed step, which
 * never draws below itself; -Infinity for the automatic grid. The finest
 * level drawn is the first whose spacing is above `startPx`, where
 * `opacityOf` must be 0 at and below `startPx`.
 */
export function chainLines(
  range: readonly [number, number],
  base: number,
  pxPerUnit: number,
  startPx: number,
  opacityOf: (spacingPx: number) => number,
  minLevel: number = -Infinity
): FadeLines {
  const empty: FadeLines = { values: [], opacity: [], level: 0, step: base };
  const [lo, hi] = range;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(lo < hi)) return empty;
  if (!(base > 0) || !(pxPerUnit > 0) || !Number.isFinite(pxPerUnit)) return empty;
  // An estimate from the logarithm (two levels per decade), then exact.
  let i = Math.floor(2 * Math.log10(startPx / (base * pxPerUnit))) - 2;
  if (!Number.isFinite(i)) return empty;
  if (i < minLevel) i = minLevel;
  while (chainStep(base, i) * pxPerUnit <= startPx) i++;
  const step = chainStep(base, i);
  const k0 = Math.ceil(lo / step);
  const k1 = Math.floor(hi / step);
  if (k1 - k0 + 1 > MAX_FADE_LINES) return { ...empty, level: i, step };
  const values: number[] = [];
  const opacity: number[] = [];
  // Counted, not `k++` to `k1`: past 2^53 a tick index no longer changes
  // when 1 is added, and the loop never ended (ticket 2572).
  const count = k1 - k0 + 1;
  for (let n = 0; n < count; n++) {
    const k = k0 + n;
    let spacing = Infinity;
    if (k !== 0) {
      // The coarsest level k·step is a multiple of.
      let j = i;
      let q = k;
      while (q % ratioAfter(j) === 0) {
        q /= ratioAfter(j);
        j++;
      }
      spacing = chainStep(base, j) * pxPerUnit;
    }
    const o = opacityOf(spacing);
    if (!(o > 0)) continue;
    const value = chainMultiple(base, i, k);
    const last = values.length - 1;
    // A step below the gap between two doubles gives one line several times.
    if (value === values[last]) opacity[last] = Math.max(opacity[last], o);
    else {
      values.push(value);
      opacity.push(o);
    }
  }
  return { values, opacity, level: i, step };
}

/**
 * One axis's ticks with `fade` (ticket 1412): the chain's lines on
 * `step` (null: the automatic grid, base 1) that show at this zoom,
 * each with its opacity in `opacity`. Labeled at the finest step
 * drawn: π multiples for a step that is one, else its decimals.
 */
export function fadedTicks(
  range: readonly [number, number],
  step: number | null,
  lengthPx: number,
  startPx: number = FADE_START_PX
): TickResult & { opacity: number[] } {
  const span = range[1] - range[0];
  const lines = chainLines(
    range,
    step ?? 1,
    lengthPx / span,
    startPx,
    s => fadeOpacity(s, startPx),
    step === null ? -Infinity : 0
  );
  const result: TickResult & { opacity: number[] } = {
    ticks: lines.values,
    opacity: lines.opacity,
    step: lines.step,
    precision: step === null ? ladderPrecision(lines.step) : stepPrecision(lines.step),
  };
  const pi = step === null ? null : piFraction(lines.step);
  if (pi) {
    const q = pi[1];
    result.label = v => formatPiMultiple(Math.round((v / Math.PI) * q), q);
  }
  return result;
}

/**
 * The spacing at which a family starts to show, with room for its labels
 * (ticket 2458): `FADE_START_PX`, or the labels' own room when that is
 * more, so a label that fades in does not run into its neighbor.
 */
export function fadeStart(
  range: readonly [number, number],
  step: number | null,
  lengthPx: number,
  room: LabelRoom
): number {
  let start = FADE_START_PX;
  // A later start leaves coarser ticks, whose labels are no wider: this settles at once.
  for (let i = 0; i < 4; i++) {
    const need = room(fadedTicks(range, step, lengthPx, start));
    if (need <= start) break;
    start = need;
  }
  return start;
}

/** One axis's minor lines with `fade`: the chain from a finer start, in the minor style. */
export function fadedMinorLines(
  range: readonly [number, number],
  step: number | null,
  lengthPx: number,
  subdivisions: number,
  startPx: number = FADE_START_PX
): FadeLines {
  const minorStart = (2 * startPx) / Math.max(1, subdivisions);
  return chainLines(
    range,
    step ?? 1,
    lengthPx / (range[1] - range[0]),
    minorStart,
    s => minorFadeOpacity(s, subdivisions, startPx),
    step === null ? -Infinity : 0
  );
}

/**
 * Items split by opacity: the opaque ones (opacity 1), and one group per
 * other opacity, in order of first appearance. Each group is drawn by one
 * line renderer with its color's alpha scaled.
 */
export function groupByOpacity<T>(
  items: readonly T[],
  opacityOf: (item: T) => number
): { opaque: T[]; partial: { opacity: number; items: T[] }[] } {
  const opaque: T[] = [];
  const partial = new Map<number, T[]>();
  for (const item of items) {
    const o = opacityOf(item);
    if (o >= 1) opaque.push(item);
    else if (o > 0) {
      const group = partial.get(o);
      if (group) group.push(item);
      else partial.set(o, [item]);
    }
  }
  return { opaque, partial: [...partial].map(([opacity, group]) => ({ opacity, items: group })) };
}
