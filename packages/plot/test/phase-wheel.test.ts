/**
 * Ticket 0672: the domain-coloring phase wheel follows the usual
 * convention (Wegert's phase portraits): positive reals red, arg π/2
 * yellow, ±π cyan/teal, -π/2 blue-purple, the hue rising
 * counter-clockwise. Since ticket 2071 the renderer has no wheel of its
 * own: a complex field's default fill is math's map,
 * `colormap(fract(arg(value) / (2 * pi)), 'wheel')`, so the wheel is pinned on
 * `mapColor('wheel', fract(arg / 2π))` (every map clamps, ticket 2083),
 * and the shading over it on `shadeColor`,
 * the CPU twin of the shader's `dc_shade`.
 */

import test from 'tape';
import type { Cell } from '../src/declarative/spec.js';
import { SHADING_GAIN, shadeColor } from '../src/render/webgpu/domain-coloring.js';
import { toOklab } from '../src/render/webgpu/oklab.js';
import { PHASE_WHEEL_ZERO, RAINBOW_M1, RAINBOW_M2, mapColor } from '@versiera/core/color';
import { newLog, stubPlot } from './gpu-stub.js';

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** HSV hue in degrees, [0, 360). */
function hue([r, g, b]: readonly number[]): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** The signed distance from a to b on the hue circle, degrees in (-180, 180]. */
const hueStep = (a: number, b: number): number => ((b - a + 540) % 360) - 180;

/**
 * The default fill's color at arg w in radians, shaded by `shading` in
 * [0, 1] (0.5 unshaded) as the shader shades any fill: math's wheel, then
 * `shadeColor` with d = 2 · shading − 1 (what `phaseWheelColor` did
 * before ticket 2071).
 */
function wheelColor(arg: number, shading = 0.5): [number, number, number] {
  const turns = arg / (2 * Math.PI);
  const c = mapColor('wheel', turns - Math.floor(turns))!;
  const rgb: [number, number, number] = [c[0], c[1], c[2]];
  return shading === 0.5 ? rgb : shadeColor(rgb, shading * 2 - 1);
}

test('phase wheel — the usual colors at the four axes (ticket 0672)', t => {
  const at = (arg: number) => hue(wheelColor(arg));
  const h0 = at(0);
  t.ok(h0 < 25 || h0 > 345, `arg 0 is red (hue ${h0.toFixed(0)}°)`);
  const h1 = at(Math.PI / 2);
  t.ok(h1 > 40 && h1 < 75, `arg π/2 is yellow (hue ${h1.toFixed(0)}°)`);
  const h2 = at(Math.PI);
  t.ok(h2 > 150 && h2 < 200, `arg π is cyan/teal (hue ${h2.toFixed(0)}°)`);
  t.ok(Math.abs(hueStep(h2, at(-Math.PI))) < 1, 'arg -π is the same color');
  const h3 = at(-Math.PI / 2);
  t.ok(h3 > 210 && h3 < 280, `arg -π/2 is blue-purple (hue ${h3.toFixed(0)}°)`);
  t.end();
});

test('phase wheel — the hue rises counter-clockwise (ticket 0672)', t => {
  const n = 64;
  let total = 0;
  let falls = 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const step = hueStep(hue(wheelColor(a)), hue(wheelColor(a + (2 * Math.PI) / n)));
    total += step;
    if (step <= 0) falls++;
  }
  t.equal(falls, 0, 'every step counter-clockwise raises the hue');
  t.ok(Math.abs(total - 360) < 1, 'and one turn of arg is one turn of hue');
  t.end();
});

test('phase wheel — the renderer has no wheel of its own (ticket 2071)', t => {
  const log = newLog();
  stubPlot(log).set({ cells: [{ id: 'f', value: 'z' }] as Cell[] });
  const shader = log.shaders.find(s => s.includes('fn fragmentMain(')) ?? '';
  t.ok(shader.length > 0, 'the field is drawn');
  t.notOk(shader.includes('fn dc_fill'), 'no dc_fill');
  t.notOk(shader.includes('fn rainbow'), 'no rainbow');
  t.ok(
    /octave0 = \(abs\(carg\) \* tierScale/.test(shader) &&
      shader.includes('let carg = arg * HALF_PI_INV'),
    'the phase lines still read carg unchanged'
  );
  t.end();
});

/**
 * The wheel's formula before ticket 1973, kept as the reference: the fit
 * with its shading term, `wheel + d · M1[1]` (an additive near-gray offset
 * in encoded sRGB), d = 2 · shading − 1.
 */
function oldWheel(arg: number, shading = 0.5): [number, number, number] {
  const theta = (PHASE_WHEEL_ZERO - arg / (2 * Math.PI)) * 2 * Math.PI;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const v1 = [1, shading * 2 - 1, s];
  const v2 = [c, s * c, c * c - s * s];
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out[i] += RAINBOW_M1[j][i] * v1[j] + RAINBOW_M2[j][i] * v2[j];
  }
  return out;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

test("phase wheel — math's wheel map is the old fill, unshaded and clamped (tickets 1973, 2071)", t => {
  let worst = 0;
  for (let k = 0; k < 1000; k++) {
    const arg = -Math.PI + (2 * Math.PI * k) / 999;
    const [a, b] = [wheelColor(arg), oldWheel(arg).map(clamp01)];
    worst = Math.max(worst, ...a.map((x, ch) => Math.abs(x - b[ch])));
  }
  t.ok(
    worst <= 1e-12,
    `mapColor('wheel', fract(arg / 2π)) at 1 000 angles in [-π, π] (worst ${worst})`
  );
  t.deepEqual(shadeColor([0.2, 1.3, -0.1], 0), [0.2, 1.3, -0.1], 'd = 0 passes the color through');
  t.end();
});

test('phase wheel — shading as Oklab lightness is within half a JND of the old shading (ticket 1973, D40 C13)', t => {
  t.equal(
    RAINBOW_M1[1].join(),
    '0.12769652,0.14082407,0.13691271',
    "the old shading's sRGB offset"
  );
  let worstE = 0;
  let worstChannel = 0;
  let sumE = 0;
  let n = 0;
  for (let i = 0; i < 720; i++) {
    const arg = -Math.PI + (2 * Math.PI * i) / 720;
    for (let j = 0; j < 10; j++) {
      const d = -0.7 + (1.4 * j) / 9;
      const shading = (d + 1) / 2;
      const now = wheelColor(arg, shading);
      const before = oldWheel(arg, shading).map(clamp01);
      const [a, b] = [toOklab(now), toOklab(before)];
      const e = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      worstE = Math.max(worstE, e);
      sumE += e;
      n++;
      for (let ch = 0; ch < 3; ch++) {
        worstChannel = Math.max(worstChannel, Math.abs(now[ch] - before[ch]) * 255);
      }
    }
  }
  t.equal(n, 7200, '7 200 pairs of an angle and a d in [-0.7, 0.7]');
  t.ok(
    worstE <= 0.012,
    `ΔE (Oklab) at most 0.012: largest ${worstE.toFixed(4)}, mean ${(sumE / n).toFixed(4)}`
  );
  t.ok(worstChannel <= 30, `every channel within 30/255: largest ${worstChannel.toFixed(1)}/255`);
  // The lightness moves by the gain times d where nothing clamps (to the
  // precision of the published Oklab matrices, which are not exact inverses).
  const base = wheelColor(1);
  const lighter = wheelColor(1, 0.6);
  t.ok(
    Math.abs(toOklab(lighter)[0] - toOklab(base)[0] - SHADING_GAIN * 0.2) < 1e-6,
    'L moves by SHADING_GAIN · d'
  );
  t.end();
});

test('phase wheel — the shader shades any fill in Oklab, and skips it at strength 0 (ticket 1973)', t => {
  const log = newLog();
  stubPlot(log).set({ cells: [{ id: 'f', value: 'z' }] as Cell[] });
  const shader = log.shaders.find(s => s.includes('fn fragmentMain(')) ?? '';
  t.ok(shader.includes(`const DC_SHADING_GAIN: f32 = ${SHADING_GAIN};`), 'the gain, written once');
  t.ok(
    shader.includes('fn cm_toOklab(') && shader.includes('fn cm_fromOklab('),
    'the Oklab conversions'
  );
  t.notOk(shader.includes('fn cm_colormap('), 'and not the color maps');
  t.ok(
    shader.includes('let fillRgb = select(u.fillColor.rgb, exprColor.rgb, expression);'),
    'the fill is one color or the color expression (tickets 1317, 2071)'
  );
  t.ok(
    shader.includes('let shaded = select(dc_shade(fillRgb, d), fillRgb, strength == 0.0);'),
    'shaded unless the strength is 0'
  );
  t.notOk(
    /if \(part\) \{\s*\/\/ The lines over/.test(shader),
    "a part's fill no longer returns early"
  );
  t.end();
});
