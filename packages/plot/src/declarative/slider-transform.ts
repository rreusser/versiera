/**
 * A slider's `transform` (ticket 2857): the function that says where on
 * its track a value sits. The track is even in `f(value)`, so `log`
 * gives every decade the same length. The transform changes only where
 * the thumb is: the slider's value, range and step are as written.
 *
 * It is written as the name of a function of one number (`"log"`,
 * `"sqrt"`), or as an expression in the slider's own name (`"log(k)"`,
 * `"k^3"`). It reads nothing else: it is editor configuration and joins
 * no dependency graph, as the range does. A function with a known
 * inverse is inverted exactly; any other by Newton's iteration, kept
 * inside the range by bisection. Pure.
 */

/** Where a slider's values sit on its track. */
export interface SliderScale {
  /** The track's ends, `min < max`: `to` of the range's ends. */
  min: number;
  max: number;
  /** The position of a value. */
  to(value: number): number;
  /** The value at a position, within the slider's range. */
  from(position: number): number;
}

/** Compiles an expression to a function of named numbers; throws an `Error` that says why not. */
export type CompileExpression = (source: string) => (values: Record<string, number>) => number;

/** Whether a transform is the logarithm, whose range cannot hold zero. */
export function isLogTransform(transform: string | undefined): boolean {
  return transform?.trim() === 'log';
}

/** The functions inverted exactly, by name. */
const INVERSES: Readonly<Record<string, (t: number) => number>> = {
  log: Math.exp,
  log2: t => 2 ** t,
  log10: t => 10 ** t,
  exp: Math.log,
  sqrt: t => t * t,
  cbrt: t => t * t * t,
  sinh: Math.asinh,
  asinh: Math.sinh,
  tanh: Math.atanh,
  atanh: Math.tanh,
};

const WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A transform as an expression in `name`: a function's bare name is called on it. */
export function transformSource(transform: string, name: string): string {
  const text = transform.trim();
  return WORD.test(text) && text !== name ? `${text}(${name})` : text;
}

/** The function a transform calls on the name alone (`log` of `log(k)`), or undefined. */
function calledAlone(source: string, name: string): string | undefined {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)$/.exec(source);
  return m && m[2] === name ? m[1] : undefined;
}

/** How many values of the range a transform is checked at. */
const SAMPLES = 33;

/**
 * The scale of a slider `name` over `[min, max]` with `transform`, or
 * why it has none: the text does not compile, reads another name, is
 * not a real number somewhere in the range, or does not go one way.
 */
export function sliderScale(
  compile: CompileExpression,
  transform: string,
  name: string,
  min: number,
  max: number
): { scale: SliderScale } | { problem: string } {
  // The logarithm of a range below zero is of the value's size, turned so that it still goes up.
  if (isLogTransform(transform) && max < 0 && min < max) {
    const to = (value: number): number => -Math.log(-value);
    const from = (position: number): number => Math.min(max, Math.max(min, -Math.exp(-position)));
    return { scale: { min: to(min), max: to(max), to, from } };
  }
  const source = transformSource(transform, name);
  let f: (values: Record<string, number>) => number;
  try {
    f = compile(source);
  } catch (e) {
    return { problem: `the slider's transform \`${transform}\` can't be used: ${messageOf(e)}` };
  }
  const to = (value: number): number => f({ [name]: value });
  const range = `[${min}, ${max}]`;
  let direction = 0;
  let before = NaN;
  for (let k = 0; k < SAMPLES; k++) {
    const x = min + ((max - min) * k) / (SAMPLES - 1);
    const t = to(x);
    if (!Number.isFinite(t)) {
      return {
        problem:
          `the slider's transform \`${source}\` is not a real number at ${name} = ${x}: ` +
          `it must be defined over the range ${range} and read only \`${name}\`. The slider is linear`,
      };
    }
    if (k > 0) {
      const d = Math.sign(t - before);
      if (d === 0 || (direction !== 0 && d !== direction)) {
        return {
          problem:
            `the slider's transform \`${source}\` must increase, or decrease, all the way over ` +
            `the range ${range}, and it does not near ${name} = ${x}. The slider is linear`,
        };
      }
      direction = d;
    }
    before = t;
  }
  const [a, b] = [to(min), to(max)];
  const known = INVERSES[calledAlone(source, name) ?? ''];
  const clampValue = (x: number): number => Math.min(max, Math.max(min, x));
  const from = (position: number): number =>
    clampValue(known ? known(position) : solve(to, position, min, max, a, b));
  return { scale: { min: Math.min(a, b), max: Math.max(a, b), to, from } };
}

/**
 * The `x` in `[lo, hi]` where the monotonic `f` is `y`: Newton's
 * iteration from the linear guess, each step kept inside the bracket
 * that the sign of `f(x) - y` narrows, and replaced by its midpoint
 * when it leaves it or the slope is zero.
 */
function solve(
  f: (x: number) => number,
  y: number,
  lo: number,
  hi: number,
  flo: number,
  fhi: number
): number {
  const rising = fhi > flo;
  if (rising ? y <= flo : y >= flo) return lo;
  if (rising ? y >= fhi : y <= fhi) return hi;
  let x = lo + ((hi - lo) * (y - flo)) / (fhi - flo);
  const span = Math.abs(hi - lo);
  const tolerance = 1e-12 * Math.max(1, span);
  for (let step = 0; step < 100; step++) {
    const fx = f(x);
    const error = fx - y;
    if (error === 0) return x;
    if (error > 0 === rising) hi = x;
    else lo = x;
    if (hi - lo <= tolerance) break;
    // Small beside `x`, so that a slope that vanishes (`k^3` at 0) is still read near it.
    const h = Math.max(1e-6 * Math.abs(x), 1e-9 * span);
    const slope = (f(x + h) - f(x - h)) / (2 * h);
    const next = x - error / slope;
    const inside = Number.isFinite(next) && next > lo && next < hi;
    const moved = inside ? next : (lo + hi) / 2;
    if (Math.abs(moved - x) <= tolerance) return moved;
    x = moved;
  }
  return x;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
