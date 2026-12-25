/**
 * "Nice" tick generation — pick round numbers that fit the visible
 * range with roughly the right count of ticks for the plot size.
 *
 * Algorithm (standard 1-2-5 ladder):
 *   1. Compute the rough step `(max - min) / targetCount`.
 *   2. Find the order of magnitude `m = 10^floor(log10(step))`.
 *   3. Round the normalized step up to the next member of {1, 2, 5, 10}.
 *   4. Generate ticks at integer multiples of `step` within [min, max].
 *
 * The result tracks both the tick positions and the place of the last
 * digit a label needs, which is the step's (so we don't print
 * `0.30000000000004` because of float noise).
 */

export interface TickResult {
  ticks: number[];
  /** The step between adjacent ticks (always > 0) */
  step: number;
  /**
   * The decimal places a label needs; negative when the step's last digit
   * is before the point (-22 for a step of 2e22, ticket 2582).
   */
  precision: number;
  /**
   * A tick's label, when it is not `formatTick(value, precision)`: a
   * fixed step that is a rational multiple of π labels `π/2`, `π`, …
   * (ticket 1386). Read it through `tickLabel`.
   */
  label?: (value: number) => string;
  /**
   * Each tick's opacity, in (0, 1], when the grid fades with zoom
   * (ticket 1412, `render/axes/grid-fade.ts`); absent means all opaque.
   */
  opacity?: number[];
}

export function niceTicks(min: number, max: number, targetCount: number = 8): TickResult {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    return { ticks: [], step: 1, precision: 0 };
  }
  const range = max - min;
  const roughStep = range / Math.max(1, targetCount);
  // The power of ten and the step are read as decimal text, which gives
  // the nearest double on every engine. `Math.pow(10, -21)` is one bit off
  // on some, and the first tick of [3e-20, 6.6e-20] then depends on it.
  const exponent = Math.floor(Math.log10(roughStep));
  const magnitude = Number(`1e${exponent}`);
  // A range of a few of the smallest doubles has no step.
  if (!(magnitude > 0)) return { ticks: [], step: 1, precision: 0 };
  const normalized = roughStep / magnitude;
  let stepFactor: number;
  if (normalized < 1.5) stepFactor = 1;
  else if (normalized < 3) stepFactor = 2;
  else if (normalized < 7) stepFactor = 5;
  else stepFactor = 10;
  const step =
    stepFactor === 10 ? Number(`1e${exponent + 1}`) : Number(`${stepFactor}e${exponent}`);
  if (!(step > 0) || !Number.isFinite(step)) return { ticks: [], step: 1, precision: 0 };

  // Precision needed: enough decimal places to distinguish adjacent ticks.
  const precision = ladderPrecision(step);

  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  // Iterate by integer count to avoid float drift on `+= step`.
  const last = Math.floor(max / step) * step;
  const count = Math.round((last - first) / step) + 1;
  for (let i = 0; i < count; i++) {
    const v = first + i * step;
    // Snap to zero if we're within 1% of the step (kills `-1.5e-16` style noise).
    const tick = Math.abs(v) < step * 1e-9 ? 0 : v;
    // A step below the gap between two doubles gives one tick several times.
    if (tick !== ticks[ticks.length - 1]) ticks.push(tick);
  }
  return { ticks, step, precision };
}

/**
 * Decimal places for a step of the 1-2-5 ladder: enough to tell two
 * neighbors apart, negative for a step of 10 or more.
 */
export function ladderPrecision(step: number): number {
  return 0 - Math.floor(Math.log10(step));
}

/** The longest number written out in full where the exponent form is shorter, in characters. */
const MAX_PLAIN = 10;

/** `|value|`'s decimal digits, and the power of ten of the first one. */
function decimalDigits(value: number, precision: number): { digits: string; exponent: number } {
  const whole = value.toExponential().split('e');
  const places = Number(whole[1]) + precision;
  // Rounded at the step's last digit, which drops the double's noise. Past
  // 14 places the step is near what a double resolves: every digit it has.
  const [m, e] = places > 14 ? whole : value.toExponential(Math.max(0, places)).split('e');
  return { digits: m.replace(/[-.]/g, '').replace(/0+$/, ''), exponent: Number(e) };
}

/** The characters of a number written out, the sign aside. */
const plainLength = (exponent: number, precision: number): number =>
  Math.max(1, exponent + 1) + (precision > 0 ? precision + 1 : 0);

/** A nonzero value as `1.5e-7`, its digits stopping at the step's last one, as `formatTick`'s do. */
export function formatExponent(value: number, precision: number): string {
  const { digits, exponent } = decimalDigits(value, precision);
  const rest = digits.slice(1);
  return `${value < 0 ? '-' : ''}${digits[0]}${rest && `.${rest}`}e${exponent}`;
}

/**
 * Format a tick value at the given precision (`TickResult.precision`),
 * trimming trailing zeros. Its digits stop at the step's last one, so no
 * noise of the double shows and neighbors differ (ticket 2582).
 *
 * Past 6 decimals a small value is written `1.5e-7`; a larger one
 * (`1.0000005`) keeps its decimals. A number over `MAX_PLAIN` characters is
 * written `5e17` where that is shorter. `largest` is the axis's largest
 * value, so that its labels take one form.
 */
export function formatTick(
  value: number,
  precision: number,
  largest: number = Math.abs(value)
): string {
  if (!Number.isFinite(value)) return '';
  // Less than half of the last digit's place.
  if (value === 0 || Math.abs(value) < 0.5 * 10 ** -precision) return '0';
  const { digits, exponent } = decimalDigits(value, precision);
  const sign = value < 0 ? '-' : '';
  const top = Math.floor(Math.log10(Math.max(largest, Math.abs(value))));
  const plain = plainLength(top, precision);
  // The exponent form of the largest: its digits, the point and `e17`.
  const short = top + precision + 2 + `e${top}`.length;
  if ((precision > 6 && Math.abs(value) < 1e-3) || (plain > MAX_PLAIN && short < plain)) {
    return formatExponent(value, precision);
  }
  if (exponent < 0) return `${sign}0.${'0'.repeat(-exponent - 1)}${digits}`;
  const before = digits.slice(0, exponent + 1).padEnd(exponent + 1, '0');
  const after = digits.slice(exponent + 1);
  return `${sign}${before}${after && `.${after}`}`;
}

/** A tick's label: its result's own `label`, else `formatTick` at its precision. */
export function tickLabel(result: TickResult, value: number): string {
  if (result.label) return result.label(value);
  const { ticks, precision } = result;
  const largest = Math.max(Math.abs(ticks[0] ?? 0), Math.abs(ticks[ticks.length - 1] ?? 0));
  return formatTick(value, precision, largest);
}

// ---- a fixed step (ticket 1386) ----

/**
 * The fewest CSS pixels between two lines of a fixed step: room for a
 * label such as `-15π/2` at the default size. Zoomed out
 * past it, the step is multiplied by a 1-2-5 factor (`stepTicks`).
 */
export const MIN_STEP_PX = 56;

/**
 * Decimal places that write every multiple of `step` exactly, or, for a
 * step that has no such number, 6 or three more digits than it starts at:
 * `0.25` takes 2, `2.5` takes 1, `1` takes 0. Unlike the ladder's
 * precision, a step need not be a power of ten times 1, 2 or 5.
 */
export function stepPrecision(step: number): number {
  const first = 0 - Math.floor(Math.log10(step));
  const most = Math.max(6, 3 + first);
  // From the step's first digit on; no decimals before the point's.
  for (let p = Math.max(0, first); p < most; p++) {
    // In two factors: 10^p alone overflows for the smallest steps.
    const scaled = step * 10 ** Math.min(p, 300) * 10 ** Math.max(0, p - 300);
    if (Math.abs(scaled - Math.round(scaled)) <= 1e-9 * Math.abs(scaled)) return p;
  }
  return most;
}

/**
 * `x` as `[n, q]` with `x = n·π/q` in lowest terms and `q` at most
 * `maxDenominator`, or null when it is not such a multiple of π (or 0).
 */
export function piFraction(x: number, maxDenominator: number = 12): [number, number] | null {
  if (!Number.isFinite(x) || x === 0) return null;
  const r = x / Math.PI;
  for (let q = 1; q <= maxDenominator; q++) {
    const n = Math.round(r * q);
    if (n !== 0 && Math.abs(r * q - n) <= 1e-9 * Math.max(1, Math.abs(r * q))) return [n, q];
  }
  return null;
}

/** `n·π/q` written as a label: `0`, `π`, `-π`, `π/2`, `3π/2`, `-2π/3`, `2π`. */
export function formatPiMultiple(n: number, q: number): string {
  if (n === 0) return '0';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.abs(n), q);
  const num = n / g;
  const den = q / g;
  const sign = num < 0 ? '-' : '';
  const coefficient = Math.abs(num) === 1 ? '' : String(Math.abs(num));
  return `${sign}${coefficient}π${den === 1 ? '' : `/${den}`}`;
}

/**
 * Ticks at integer multiples of a fixed `step` within [min, max]
 * (ticket 1386). When that would be more than `maxCount` ticks, the
 * step is multiplied by the smallest factor on the 1-2-5 ladder (1, 2,
 * 5, 10, 20, …) that fits, so lines never crowd; zoomed in, the step
 * stays as given. A step that is a rational multiple of π labels its
 * ticks `π/2`, `π`, `3π/2`, …; any other is labeled by `formatTick`
 * with the decimals the step needs.
 */
export function stepTicks(min: number, max: number, step: number, maxCount: number): TickResult {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max || !(step > 0)) {
    return { ticks: [], step: step > 0 ? step : 1, precision: 0 };
  }
  const limit = Math.max(1, Math.floor(maxCount));
  const count = (s: number) => Math.floor(max / s) - Math.ceil(min / s) + 1;
  let s = step;
  search: for (let decade = 1; decade < 1e300; decade *= 10) {
    for (const f of [1, 2, 5]) {
      s = step * f * decade;
      if (count(s) <= limit) break search;
    }
  }
  const first = Math.ceil(min / s);
  const last = Math.floor(max / s);
  const ticks: number[] = [];
  // Counted: past 2^53 `k++` leaves `k` as it is, and this filled the
  // array until it threw (ticket 2572). There, neighbors can be one double.
  for (let n = 0; n <= last - first && n < limit; n++) {
    const k = first + n;
    const tick = k === 0 ? 0 : k * s;
    if (tick !== ticks[ticks.length - 1]) ticks.push(tick);
  }
  const result: TickResult = { ticks, step: s, precision: stepPrecision(s) };
  const pi = piFraction(s);
  if (pi) {
    const q = pi[1];
    result.label = v => formatPiMultiple(Math.round((v / Math.PI) * q), q);
  }
  return result;
}

/**
 * One axis's ticks: the automatic ladder (`niceTicks`, unchanged) when
 * `step` is null, else `stepTicks` with room for one line per
 * `MIN_STEP_PX` of the axis's `lengthPx`.
 */
export function axisTicks(
  range: readonly [number, number],
  step: number | null,
  lengthPx: number,
  targetCount: number = 8
): TickResult {
  if (step === null) return niceTicks(range[0], range[1], targetCount);
  return stepTicks(range[0], range[1], step, Math.max(2, Math.floor(lengthPx / MIN_STEP_PX)));
}

// ---- room for the labels (ticket 2458) ----

/** The spacing, CSS px, that a tick set's labels need between two ticks. */
export type LabelRoom = (ticks: TickResult) => number;

/**
 * `axisTicks` with room for its labels: the step grows along its own
 * ladder until two neighbors are `room` apart. Labels that fit at the
 * usual count are left alone. When even the coarsest step with a tick in
 * view crowds its labels, one tick is kept.
 */
export function fittedTicks(
  range: readonly [number, number],
  step: number | null,
  lengthPx: number,
  targetCount: number,
  room: LabelRoom
): TickResult {
  const pxPerUnit = lengthPx / (range[1] - range[0]);
  const fits = (t: TickResult) => t.ticks.length < 2 || t.step * pxPerUnit >= room(t);
  let best = axisTicks(range, step, lengthPx, targetCount);
  for (let count = best.ticks.length - 1; !fits(best); count--) {
    const next =
      count < 1
        ? null
        : step === null
          ? niceTicks(range[0], range[1], count)
          : stepTicks(range[0], range[1], step, count);
    if (!next || next.ticks.length === 0) return { ...best, ticks: best.ticks.slice(0, 1) };
    if (next.step > best.step) best = next;
  }
  return best;
}
