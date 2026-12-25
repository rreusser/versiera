/**
 * Ticket 1312: the color library's WGSL (`COLOR_WGSL`) and its
 * JavaScript agree. The test interpreter runs the WGSL in f64 with its
 * off-domain rule on (a `pow` of a negative number gives a finite
 * garbage value), so a conversion that is right only for in-range
 * colors fails here.
 */

import test from 'tape';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import type { Rgba } from './css.js';
import { clampColor } from './css.js';
import { COLOR_MAPS, mapColor } from './maps.js';
import {
  darken,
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
import { linearRgbToSrgb, oklabToSrgb, srgbToLinearRgb, srgbToOklab, type Vec3 } from './spaces.js';
import { COLOR_WGSL, mapCallWgsl } from './wgsl.js';

type V = { x: number; y: number; z: number; w?: number };

const EPS = 1e-9;
const wgsl = parseWgsl(COLOR_WGSL);

const v3 = (c: readonly number[]): V => ({ x: c[0], y: c[1], z: c[2] });
const v4 = (c: Rgba): V => ({ x: c[0], y: c[1], z: c[2], w: c[3] });
const list = (v: V): number[] => (v.w === undefined ? [v.x, v.y, v.z] : [v.x, v.y, v.z, v.w]);
const far = (a: readonly number[], b: readonly number[]): number =>
  a.length !== b.length ? Infinity : Math.max(...a.map((x, i) => Math.abs(x - b[i])));

/**
 * The colors every function is run on: black, white, primaries, alpha 0
 * and 0.5, and colors outside [0, 1] (a channel below, one above, both;
 * and one whose LMS response is negative).
 */
const COLORS: readonly Rgba[] = [
  [0, 0, 0, 1],
  [1, 1, 1, 1],
  [1, 0, 0, 1],
  [0, 0, 1, 1],
  [1, 0.5, 0, 1],
  [0.5, 0.5, 0.5, 1],
  [0.2, 0.4, 0.6, 0],
  [0.1, 0.7, 0.3, 0.5],
  [0.9, 0.1, 0.6, 0.25],
  [-0.2, 0.5, 0.5, 1],
  [0.5, 1.3, 0.2, 1],
  [-0.3, 1.4, 0.5, 0.8],
  [-0.5, 0, 0, 1],
];
const TS = [-1, 0, 0.3, 1, 2];
const KS = [-0.5, 0, 0.2, 1];

/** The largest difference between `js` and the WGSL function `name` over `cases`. */
function worst<A extends unknown[]>(
  name: string,
  cases: readonly A[],
  toWgsl: (...a: A) => unknown[],
  js: (...a: A) => readonly number[]
): number {
  let out = 0;
  for (const c of cases) {
    const got = list(wgsl.call(name, toWgsl(...c) as never) as V);
    const d = far(got, js(...c));
    out = Math.max(out, Number.isNaN(d) ? Infinity : d);
  }
  return out;
}

test('1312: every map, color_map against mapColor at 201 values of t in [-0.5, 1.5]', t => {
  for (const [i, m] of COLOR_MAPS.entries()) {
    let d = 0;
    for (let j = 0; j <= 200; j++) {
      const x = -0.5 + j / 100;
      d = Math.max(d, far(list(wgsl.call('color_map', [i, x]) as V), mapColor(i, x)!));
    }
    t.ok(d <= EPS, `${m.name}: ${d.toExponential(1)}`);
  }
  t.end();
});

test('1312: mapCallWgsl writes one map at t as color_map does', t => {
  for (const [i, m] of COLOR_MAPS.entries()) {
    const one = parseWgsl(
      `${COLOR_WGSL}\nfn one(t: f32) -> vec4f { return ${mapCallWgsl(m.name, 't')}; }`
    );
    let d = 0;
    for (const x of [-0.7, -0.2, 0, 0.25, 0.5, 1, 1.3, 2.6]) {
      d = Math.max(
        d,
        far(list(one.call('one', [x]) as V), list(wgsl.call('color_map', [i, x]) as V))
      );
    }
    t.equal(d, 0, `${m.name}`);
  }
  t.equal(mapCallWgsl('nope', 't'), null, 'an unknown map is null');
  t.equal(mapCallWgsl(COLOR_MAPS.length, 't'), null, 'an index past the table is null');
  t.end();
});

test('1312: the conversions, on every color', t => {
  const cases = COLORS.map(c => [[c[0], c[1], c[2]] as Vec3] as [Vec3]);
  const conversions: [string, (c: Vec3) => Vec3][] = [
    ['color_srgbToLinear', srgbToLinearRgb],
    ['color_linearToSrgb', linearRgbToSrgb],
    ['color_toOklab', srgbToOklab],
    ['color_fromOklab', oklabToSrgb],
  ];
  for (const [name, js] of conversions) {
    const d = worst(name, cases, c => [v3(c)], js);
    t.ok(d <= EPS, `${name}: ${d.toExponential(1)}`);
  }
  const labs = COLORS.map(c => [srgbToOklab([c[0], c[1], c[2]])] as [Vec3]);
  const d = worst('color_fromOklab', labs, c => [v3(c)], oklabToSrgb);
  t.ok(d <= EPS, `color_fromOklab of each color's Oklab: ${d.toExponential(1)}`);
  t.end();
});

test('1312: the mixes, on every pair of colors, at t in {-1, 0, 0.3, 1, 2}', t => {
  const cases = COLORS.flatMap(a =>
    COLORS.flatMap(b => TS.map(x => [a, b, x] as [Rgba, Rgba, number]))
  );
  const mixes: [string, (a: Rgba, b: Rgba, t: number) => Rgba][] = [
    ['color_interpolateOklab', interpolateOklab],
    ['color_interpolateSRGB', interpolateSRGB],
    ['color_interpolateLinear', interpolateLinear],
  ];
  for (const [name, js] of mixes) {
    const d = worst(name, cases, (a, b, x) => [v4(a), v4(b), x], js);
    t.ok(d <= EPS, `${name}, ${cases.length} cases: ${d.toExponential(1)}`);
  }
  t.end();
});

test('1312: withAlpha, lighten, darken and clamp, on every color', t => {
  const withA = COLORS.flatMap(c => TS.map(a => [c, a] as [Rgba, number]));
  const byK = COLORS.flatMap(c => KS.map(k => [c, k] as [Rgba, number]));
  const each = COLORS.map(c => [c] as [Rgba]);
  const rows: [string, number][] = [
    ['color_withAlpha', worst('color_withAlpha', withA, (c, a) => [v4(c), a], withAlpha)],
    ['color_lighten', worst('color_lighten', byK, (c, k) => [v4(c), k], lighten)],
    ['color_darken', worst('color_darken', byK, (c, k) => [v4(c), k], darken)],
    ['color_clamp', worst('color_clamp', each, c => [v4(c)], clampColor)],
  ];
  for (const [name, d] of rows) t.ok(d <= EPS, `${name}: ${d.toExponential(1)}`);
  t.end();
});

test('1312: the sources rgb, hsl and oklch', t => {
  const channels = COLORS.flatMap(c =>
    TS.map(a => [c[0], c[1], c[2], a] as [number, number, number, number])
  );
  t.ok(worst('color_rgb', channels, (...a) => a, rgb) <= EPS, 'color_rgb');
  const hues = [-480, -120, 0, 30, 59.5, 200, 359.9, 400, 725.5];
  const hsls = hues.flatMap(h =>
    COLORS.map(c => [h, c[1], c[2], c[3]] as [number, number, number, number])
  );
  const dh = worst('color_hsl', hsls, (...a) => a, hsl);
  t.ok(dh <= EPS, `color_hsl, ${hsls.length} cases: ${dh.toExponential(1)}`);
  const oklchs = [0, 0.3, 0.628, 1, 1.2].flatMap(L =>
    [0, 0.1, 0.3].flatMap(C =>
      [-30, 0, 140, 250, 400].map(h => [L, C, h, 0.7] as [number, number, number, number])
    )
  );
  const dl = worst('color_oklch', oklchs, (...a) => a, oklch);
  t.ok(dl <= EPS, `color_oklch, ${oklchs.length} cases: ${dl.toExponential(1)}`);
  t.end();
});

test('1312: the off-domain rule catches a cube root of a negative number', t => {
  const right = 'let q = sign(lms) * pow(abs(lms), vec3f(1.0 / 3.0));';
  t.ok(COLOR_WGSL.includes(right), 'color_toOklab takes the cube root by symmetry');
  const wrong = parseWgsl(COLOR_WGSL.replace(right, 'let q = pow(lms, vec3f(1.0 / 3.0));'));
  const negative: Vec3 = [-0.5, 0, 0];
  const d = far(list(wrong.call('color_toOklab', [v3(negative)]) as V), srgbToOklab(negative));
  t.ok(d > 1e-3, `a copy with pow(lms, 1/3) does not agree on (-0.5, 0, 0): ${d.toExponential(1)}`);
  const inRange = far(
    list(wrong.call('color_toOklab', [v3([0.2, 0.4, 0.6])]) as V),
    srgbToOklab([0.2, 0.4, 0.6])
  );
  t.ok(inRange <= EPS, 'and agrees in range, so only the off-domain rule can catch it');
  t.end();
});

test('0568: color_gradientSegment is gradientSegment', t => {
  let d = 0;
  let cases = 0;
  for (const n of [2, 3, 4, 7])
    for (const x of [-1, 0, 0.1, 1 / 3, 0.5, 2 / 3, 0.999, 1, 2]) {
      const { i, u } = gradientSegment(n, x);
      const got = wgsl.call('color_gradientSegment', [n, x]) as { x: number; y: number };
      d = Math.max(d, Math.abs(got.x - i), Math.abs(got.y - u));
      cases++;
    }
  t.ok(d <= EPS, `${cases} cases: ${d.toExponential(1)}`);
  t.end();
});

test('2042: color_hsl is hsl for s above 1 and l outside [0, 1]', t => {
  const cases: [number, number, number, number][] = [];
  for (const h of [-30, 10, 130, 250])
    for (const s of [-0.5, 0, 0.7, 1.5, 3])
      for (const l of [-0.3, 0, 0.4, 1, 1.25]) cases.push([h, s, l, 1]);
  const d = worst('color_hsl', cases, (...a) => a, hsl);
  t.ok(d <= EPS, `${cases.length} cases: ${d.toExponential(1)}`);
  t.end();
});
