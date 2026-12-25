import test from 'tape';
import {
  createConstraint,
  createRange,
  reciprocalConstraint,
  multiplyRanges,
  imaginaryConstraint,
  powerConstraint,
  powerRange,
  rangeContains,
  realConstraint,
  reciprocalRange,
  type Constraint,
  type Range,
} from './constraints.js';

// Ticket 0250: `powerRange` must contain v^n for every v in the base
// range, including negative exponents over ranges that touch or span zero.

/** Base ranges of every shape: spanning zero, touching it, one-signed, unbounded. */
const SHAPES: Array<[number, boolean, number, boolean]> = [
  [-1, true, 2, true],
  [-2, true, 1, true],
  [-2, false, 2, false],
  [0, true, 1, true],
  [0, false, 1, true],
  [-1, true, 0, true],
  [-1, true, 0, false],
  [0.5, true, 3, true],
  [0.5, false, 3, false],
  [-3, true, -0.5, true],
  [-3, false, -0.5, false],
  [0, true, 0, true],
  [2, true, 2, true],
  [-Infinity, false, Infinity, false],
  [0, true, Infinity, false],
  [-Infinity, false, -1, true],
];

const EXPONENTS = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];

// Ticket 0258: fractional exponents, sampled over nonnegative bases only
// (a negative base gives a complex power, and the range stays unbounded).
const FRACTIONAL_EXPONENTS = [-2.5, -1.5, -0.5, -1 / 3, 1 / 3, 0.5, 1.5, 2.5];

/** Points in `r`: its attained endpoints and a sweep of interior points. */
function samples(r: Range): number[] {
  const lo = isFinite(r.min.value) ? r.min.value : Math.min(-1e6, r.max.value - 1e6);
  const hi = isFinite(r.max.value) ? r.max.value : Math.max(1e6, r.min.value + 1e6);
  const out: number[] = [];
  const steps = 64;
  for (let k = 0; k <= steps; k++) out.push(lo + ((hi - lo) * k) / steps);
  // Points near zero, where negative powers blow up.
  for (const s of [1e-3, 1e-1, 0.25, 0.5]) out.push(s, -s);
  return [...out, r.min.value, r.max.value, 0].filter(v => rangeContains(r, v));
}

function show(r: Range): string {
  return `${r.min.inclusive ? '[' : '('}${r.min.value}, ${r.max.value}${r.max.inclusive ? ']' : ')'}`;
}

test('powerRange contains every sampled power (property, 0250, 0258)', t => {
  let failures = 0;
  let checked = 0;
  for (const [a, ai, b, bi] of SHAPES) {
    const base = createRange(a, ai, b, bi);
    const exponents = a >= 0 ? [...EXPONENTS, ...FRACTIONAL_EXPONENTS] : EXPONENTS;
    for (const n of exponents) {
      const out = powerRange(base, n);
      for (const v of samples(base)) {
        const y = Math.pow(v, n);
        if (!isFinite(y)) continue; // 0^-n: no finite value to contain
        checked++;
        if (!rangeContains(out, y)) {
          failures++;
          t.fail(`${show(base)} ** ${n} = ${show(out)} misses ${v} ** ${n} = ${y}`);
        }
      }
    }
  }
  t.equal(failures, 0, `${checked} sampled powers lie in their computed ranges`);
  t.end();
});

test('powerConstraint contains every sampled power of a real or imaginary base (0250)', t => {
  let failures = 0;
  for (const [a, ai, b, bi] of SHAPES) {
    for (const kind of ['real', 'imaginary'] as const) {
      const c: Constraint =
        kind === 'real' ? realConstraint(a, ai, b, bi) : imaginaryConstraint(a, ai, b, bi);
      for (const n of EXPONENTS) {
        const out = powerConstraint(c, n);
        for (const v of samples(createRange(a, ai, b, bi))) {
          // (v·i)^n = v^n · i^n
          const m = Math.pow(v, n);
          if (!isFinite(m)) continue;
          const k = kind === 'real' ? 0 : ((n % 4) + 4) % 4;
          const [re, im] = [
            [m, 0],
            [0, m],
            [-m, 0],
            [0, -m],
          ][k];
          if (!rangeContains(out.real, re) || !rangeContains(out.imag, im)) {
            failures++;
            t.fail(`${kind} ${show(c.real)}+${show(c.imag)}i ** ${n} misses ${re}+${im}i`);
          }
        }
      }
    }
  }
  t.equal(failures, 0, 'every sampled power lies in its constraint');
  t.end();
});

test('powerRange: ticket 0250 reproduction and attained endpoints', t => {
  const r = powerRange(createRange(-1, true, 2, true), -2);
  t.deepEqual(r, createRange(0.25, true, Infinity, false), 'x ** -2 over [-1, 2] is [0.25, ∞)');

  const sq = powerRange(createRange(0, true, 1, true), 2);
  t.ok(rangeContains(sq, 0), 'x ** 2 over [0, 1] contains 0');
  t.ok(rangeContains(sq, 1), 'x ** 2 over [0, 1] contains 1');

  const span = powerRange(createRange(-1, true, 2, true), 2);
  t.deepEqual(span, createRange(0, true, 4, true), 'x ** 2 over [-1, 2] is [0, 4]');

  const open = powerRange(createRange(0, false, 1, true), 2);
  t.notOk(rangeContains(open, 0), 'x ** 2 over (0, 1] excludes 0');

  const odd = powerRange(createRange(-1, true, 2, true), -1);
  t.ok(rangeContains(odd, -5) && rangeContains(odd, 5), 'x ** -1 over [-1, 2] is unbounded');
  t.end();
});

test('powerRange: fractional exponents keep order and attained endpoints (0258)', t => {
  t.deepEqual(
    powerRange(createRange(1, true, 4, true), -0.5),
    createRange(0.5, true, 1, true),
    'x ** -0.5 over [1, 4] is [0.5, 1]'
  );
  t.deepEqual(
    powerRange(createRange(0, true, 4, true), 0.5),
    createRange(0, true, 2, true),
    'x ** 0.5 over [0, 4] is [0, 2]'
  );
  t.deepEqual(
    powerRange(createRange(0, false, 4, true), -0.5),
    createRange(0.5, true, Infinity, false),
    'x ** -0.5 over (0, 4] is [0.5, ∞)'
  );
  const neg = powerRange(createRange(-1, true, 4, true), 0.5);
  t.ok(rangeContains(neg, -1e9) && rangeContains(neg, 1e9), 'a negative base stays unbounded');
  t.end();
});

test('reciprocalRange: an excluded zero endpoint goes to its own infinity (0257)', t => {
  t.deepEqual(
    reciprocalRange(createRange(-1, true, 0, false)),
    createRange(-Infinity, false, -1, true),
    '1 / [-1, 0) is (-∞, -1]'
  );
  t.deepEqual(
    reciprocalRange(createRange(0, false, 1, true)),
    createRange(1, true, Infinity, false),
    '1 / (0, 1] is [1, ∞)'
  );
  t.deepEqual(
    reciprocalRange(createRange(2, true, Infinity, false)),
    createRange(0, false, 0.5, true),
    '1 / [2, ∞) is (0, 0.5]'
  );
  t.end();
});

test('multiplyRanges: a finite end stays closed when another corner is infinite (ticket 0456)', t => {
  const r = multiplyRanges(createRange(2, true, 2, true), createRange(0, true, Infinity, false));
  t.equal(r.min.value, 0);
  t.equal(r.min.inclusive, true, '2 · [0, ∞) includes 0');
  t.equal(r.max.value, Infinity);
  t.equal(r.max.inclusive, false, 'an infinite bound is open');
  const open = multiplyRanges(createRange(2, true, 2, true), createRange(0, false, 1, true));
  t.equal(open.min.inclusive, false, '2 · (0, 1] still excludes 0');
  t.equal(open.max.inclusive, true, 'and includes 2');
  t.end();
});

// Ticket 2164: the reciprocal of a general complex range was unbounded, so
// `abs(1 / (k + i))` could be 0 and `log` of it was typed complex. It is
// (a − bi)/(a² + b²) in interval arithmetic: sound, and it keeps an
// imaginary part away from zero.
test('reciprocalConstraint: a complex range that excludes zero', t => {
  const rect = (a0: number, a1: number, b0: number, b1: number) =>
    createConstraint(createRange(a0, true, a1, true), createRange(b0, true, b1, true));
  const inside = (r: Range, v: number) =>
    (r.min.inclusive ? v >= r.min.value - 1e-12 : v > r.min.value - 1e-12) &&
    (r.max.inclusive ? v <= r.max.value + 1e-12 : v < r.max.value + 1e-12);
  const rects: Array<[number, number, number, number]> = [
    [0.5, 2, 1, 1],
    [-3, -0.5, -2, 4],
    [-1, 1, 0.25, 0.75],
    [0.1, 0.2, -0.3, 0.3],
    [-2, -1, -1, -0.5],
  ];
  let bad = 0;
  for (const [a0, a1, b0, b1] of rects) {
    const c = reciprocalConstraint(rect(a0, a1, b0, b1));
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 20; j++) {
        const a = a0 + ((a1 - a0) * i) / 20;
        const b = b0 + ((b1 - b0) * j) / 20;
        const d = a * a + b * b;
        if (!inside(c.real, a / d) || !inside(c.imag, -b / d)) bad++;
      }
    }
  }
  t.equal(bad, 0, 'every 1/z of the rectangle lies in the constraint');
  const lens = reciprocalConstraint(rect(0.5, 2, 1, 1));
  t.ok(
    lens.imag.min.value >= -0.8 - 1e-12 && lens.imag.max.value <= -0.2 + 1e-12,
    `1/(k + i), k in [0.5, 2]: the imaginary part is in [-0.8, -0.2] (${lens.imag.min.value}, ${lens.imag.max.value})`
  );
  t.ok(
    !rangeContains(reciprocalConstraint(rect(0.5, 2, 1, 1)).imag, 0),
    'so it excludes zero, and abs of it is positive'
  );
  t.end();
});
