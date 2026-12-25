/**
 * Ticket 1312: the color sources and operations are right (D40 C2, C4):
 * `lighten` and `darken` undo each other, even out of range; the mixes
 * reach their ends and premultiply alpha; known values; and `hsl` and
 * `oklch` agree with the CSS parser.
 */

import test from 'tape';
import { clampColor, parseCssColor, type Rgba } from './css.js';
import {
  darken,
  gradient,
  gradientSegment,
  hsl,
  interpolateLinear,
  interpolateOklab,
  interpolateSRGB,
  lighten,
  oklch,
  rgb,
  withAlpha,
} from './operations.js';

const far = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((x, i) => Math.abs(x - b[i])));

const COLORS: readonly Rgba[] = [
  [0, 0, 0, 1],
  [1, 1, 1, 1],
  [1, 0, 0, 1],
  [0.1, 0.7, 0.3, 0.5],
  [0.9, 0.1, 0.6, 0.25],
  [0.2, 0.4, 0.6, 0.8],
  [-0.2, 0.5, 0.5, 1],
  [0.5, 1.3, 0.2, 1],
  [-0.3, 1.4, 0.5, 0.8],
];
const red: Rgba = [1, 0, 0, 1];
const blue: Rgba = [0, 0, 1, 1];
const black: Rgba = [0, 0, 0, 1];
const white: Rgba = [1, 1, 1, 1];
const MIXES = { interpolateOklab, interpolateSRGB, interpolateLinear };

test('1312: darken(lighten(c, k), k) is c, out of range too', t => {
  let d = 0;
  for (const c of COLORS)
    for (const k of [-0.5, -0.1, 0.2, 0.5, 1]) d = Math.max(d, far(darken(lighten(c, k), k), c));
  t.ok(d <= 1e-10, `largest difference ${d.toExponential(1)}`);
  const bright = lighten([1, 0.9, 0.8, 1], 0.5);
  t.ok(bright[0] > 1, `lighten does not clamp: ${bright.map(x => x.toFixed(3))}`);
  t.equal(lighten([0.2, 0.4, 0.6, 0.3], 0.1)[3], 0.3, 'lighten keeps alpha');
  t.end();
});

test('1312: each mix gives a at t <= 0 and b at t >= 1; alpha 0 is transparent black', t => {
  for (const [name, mix] of Object.entries(MIXES)) {
    let d = 0;
    for (const a of COLORS)
      for (const b of COLORS) {
        for (const x of [-1, 0]) d = Math.max(d, far(mix(a, b, x), a));
        for (const x of [1, 2]) d = Math.max(d, far(mix(a, b, x), b));
      }
    t.ok(d <= 1e-10, `${name}: ends to ${d.toExponential(1)}`);
    const clear: Rgba = [0.3, 0.6, 0.9, 0];
    t.deepEqual(mix(clear, red, 0), [0, 0, 0, 0], `${name}: at alpha 0 it is transparent black`);
    t.deepEqual(
      mix(clear, [0.8, 0.1, 0.4, 0], 0.4),
      [0, 0, 0, 0],
      `${name}: two of alpha 0 mix to it`
    );
  }
  t.end();
});

test('1312: the mixes at known values', t => {
  t.ok(
    far(interpolateSRGB(red, blue, 0.5), [0.5, 0, 0.5, 1]) <= 1e-12,
    'sRGB: red and blue to (0.5, 0, 0.5)'
  );
  t.ok(
    far(interpolateLinear(black, white, 0.5), [0.7354, 0.7354, 0.7354, 1]) <= 1e-3,
    'linear: gray 0.7354'
  );
  t.ok(
    far(interpolateOklab(black, white, 0.5), [0.3886, 0.3886, 0.3886, 1]) <= 1e-3,
    'Oklab: gray 0.3886'
  );
  t.ok(
    far(interpolateSRGB([1, 0, 0, 1], [0, 0, 1, 0], 0.5), [1, 0, 0, 0.5]) <= 1e-12,
    'premultiplied: red with transparent blue keeps its hue, at alpha 0.5'
  );
  t.ok(far(interpolateOklab(red, [0, 0, 0, 0], 0.5), [1, 0, 0, 0.5]) <= 1e-12, 'and in Oklab');
  t.end();
});

test('1312: rgb, withAlpha, hsl and oklch at known values', t => {
  t.deepEqual(rgb(1.2, -0.1, 0.5), [1.2, -0.1, 0.5, 1], 'rgb takes channels as they are');
  t.deepEqual(rgb(0, 0, 0, 1.5), [0, 0, 0, 1], 'and clamps alpha');
  t.deepEqual(
    withAlpha([0.1, 0.2, 0.3, 0.4], 0.9),
    [0.1, 0.2, 0.3, 0.9],
    'withAlpha replaces alpha'
  );
  t.deepEqual(withAlpha([0.1, 0.2, 0.3, 0.4], -1), [0.1, 0.2, 0.3, 0], 'clamped');
  t.ok(far(hsl(0, 1, 0.5), red) <= 1e-12, 'hsl(0, 1, 0.5) is red');
  t.ok(far(hsl(120, 1, 0.5), [0, 1, 0, 1]) <= 1e-12, 'hsl(120, 1, 0.5) is green');
  t.ok(far(hsl(-120, 1, 0.5), hsl(240, 1, 0.5)) <= 1e-12, 'hsl(-120) is hsl(240)');
  t.ok(far(hsl(30, -2, 0.4), hsl(30, 0, 0.4)) <= 1e-12, 'hsl clamps a saturation below 0');
  t.ok(hsl(30, 2, 0.5)[2] < 0, 'and not one above 1: out of gamut, clamped when drawn');
  t.ok(hsl(30, 0.5, 1.2)[0] > 1, 'nor a lightness outside [0, 1]');
  t.ok(far(oklch(1, 0, 0), white) <= 2e-3, 'oklch(1, 0, 0) is white');
  t.ok(far(oklch(0.62796, 0.25768, 29.234), red) <= 2e-3, 'oklch(0.62796, 0.25768, 29.234) is red');
  t.ok(oklch(0.9, 0.4, 140)[0] < 0, 'oklch is not clamped: a vivid light green is out of gamut');
  t.end();
});

test('1312: hsl and oklch agree with parseCssColor, 20 colors', t => {
  const cases: [string, Rgba][] = [];
  for (const [h, s, l, a] of [
    [0, 1, 0.5, 1],
    [30, 0.8, 0.6, 0.8],
    [120, 0.5, 0.25, 1],
    [200, 0.6, 0.4, 1],
    [-120, 1, 0.5, 0.3],
    [400, 0.5, 0.5, 1],
    [275.5, 0.3, 0.9, 1],
    [59, 1, 0.1, 0.5],
    [180, 0, 0.5, 1],
    [330, 0.9, 0.7, 1],
  ])
    cases.push([`hsl(${h} ${s * 100}% ${l * 100}% / ${a})`, hsl(h, s, l, a)]);
  for (const [L, C, h, a] of [
    [0.7, 0.15, 250, 1],
    [0.62796, 0.25768, 29.234, 1],
    [0.5, 0.1, 140, 0.5],
    [0.9, 0.05, 90, 1],
    [0.3, 0.12, 300, 1],
    [0.8, 0.3, 140, 1],
    [0.45, 0.2, -30, 1],
    [1, 0, 0, 1],
    [0.6, 0.1, 400, 0.25],
    [0.2, 0.05, 200, 1],
  ])
    cases.push([`oklch(${L} ${C} ${h} / ${a})`, oklch(L, C, h, a)]);
  let d = 0;
  for (const [css, want] of cases) {
    const got = parseCssColor(css);
    d = Math.max(d, got.ok ? far(got.rgba, want) : Infinity);
  }
  t.equal(cases.length, 20);
  t.ok(d <= 1e-9, `largest difference ${d.toExponential(1)}`);
  t.end();
});

test('0568: gradient of two stops is the mix; of more, each segment is one mix', t => {
  const SPACES = {
    oklab: interpolateOklab,
    srgb: interpolateSRGB,
    linear: interpolateLinear,
  } as const;
  const TS = [-1, 0, 0.1, 0.3, 0.5, 0.7, 0.99, 1, 2];
  for (const [space, mix] of Object.entries(SPACES) as [
    keyof typeof SPACES,
    typeof interpolateOklab,
  ][]) {
    let same = true;
    for (const a of COLORS)
      for (const b of COLORS)
        for (const x of TS) {
          const g = gradient(space, x, [a, b]);
          const m = mix(a, b, x);
          if (!g.every((v, i) => Object.is(v, m[i]))) same = false;
        }
    t.ok(same, `${space}: two stops give ${space}'s mix, bit for bit`);
    // Three stops: the nested form `mix(mix(c0, c1, 2t), c2, 2t - 1)`.
    let d = 0;
    for (const x of TS) {
      const [c0, c1, c2] = [COLORS[5], COLORS[1], COLORS[3]];
      d = Math.max(
        d,
        far(gradient(space, x, [c0, c1, c2]), mix(mix(c0, c1, 2 * x), c2, 2 * x - 1))
      );
    }
    t.ok(d <= 1e-12, `${space}: three stops are the nested mix, to ${d.toExponential(1)}`);
  }
  const stops: Rgba[] = [red, white, blue, black];
  let ends = 0;
  stops.forEach((c, j) => (ends = Math.max(ends, far(gradient('oklab', j / 3, stops), c))));
  t.ok(ends <= 1e-12, `four stops: stop j at t = j / 3, to ${ends.toExponential(1)}`);
  t.deepEqual(gradientSegment(4, 1), { i: 2, u: 1 }, 't = 1 is the end of the last segment');
  t.deepEqual(gradientSegment(4, -3), { i: 0, u: 0 }, 't clamps below');
  t.deepEqual(gradientSegment(3, 0.75), { i: 1, u: 0.5 }, 'three stops at 0.75');
  t.throws(() => gradient('srgb', 0.5, [red]), /two or more/, 'one stop is not a gradient');
  t.end();
});

test('2042: hsl(h, s, l) is CSS hsl(), for s above 1 and l outside [0, 1] too', t => {
  let d = 0;
  for (const [h, s, l] of [
    [10, 1.5, 0.5],
    [10, 1.5, 0.7],
    [200, 2, 0.3],
    [120, 0.5, 1.2],
    [300, 0.8, -0.1],
    [45, -0.5, 0.5],
  ]) {
    const css = parseCssColor(`hsl(${h} ${s * 100}% ${l * 100}%)`);
    d = Math.max(d, css.ok ? far(clampColor(css.rgba), clampColor(hsl(h, s, l))) : Infinity);
  }
  t.ok(d <= 1e-9, `six colors, clamped as drawn: ${d.toExponential(1)}`);
  t.ok(far(clampColor(hsl(10, 1.5, 0.5)), [1, 0, 0, 1]) <= 1e-12, 'hsl(10, 1.5, 0.5) is red');
  t.end();
});
