/**
 * The spherical Bessel kernels (ticket 1105),
 * `src/numerics/spherical-bessel.ts`, against mpmath
 * (`spherical-bessel-reference.json`, made by
 * `spherical-bessel-reference.py` beside this file). Imports only the
 * numerics files, the table and the WGSL evaluator.
 *
 * The error measure is normwise: each row carries the size it is measured
 * against, max(|h⁽¹⁾_n(z)|, |h⁽²⁾_n(z)|) for j, y, h⁽¹⁾, h⁽²⁾ (so that a
 * real zero of j or y counts in absolute terms), the same at iz for i_n,
 * and e^(|z| − Re z) k_n(|z|) for k_n (|k_n(z)| on the positive axis; on
 * Re z < 0, where k_n has zeros, the size of its closed form's terms).
 *
 * The WGSL runs through `../wgsl-eval.ts` in f32 against the f64 JS at the
 * same f32 input, divided by 1 + |z| (an f32 phase of size |z| carries a
 * rounding of 2⁻²⁴|z|).
 */

import test from 'tape';
import type { Complex, WgslHelper } from '../../src/numerics/bessel.js';
import {
  SPHERICAL_BESSEL_WGSL,
  complexSphericalBesselI,
  complexSphericalBesselJ,
  complexSphericalBesselK,
  complexSphericalBesselY,
  complexSphericalHankel1,
  complexSphericalHankel2,
  sphericalbesseli,
  sphericalbesselj,
  sphericalbesselk,
  sphericalbessely,
} from '../../src/numerics/spherical-bessel.js';
import { parseWgsl } from '../wgsl-eval.js';
import table from './spherical-bessel-reference.json' with { type: 'json' };

type Row = [string, number, number, number, number, number, number];
const ROWS = table as Row[];

type CFn = (n: number, z: Complex) => Complex;
const COMPLEX: Record<string, CFn> = {
  sphericalbesselj: complexSphericalBesselJ,
  sphericalbessely: complexSphericalBesselY,
  sphericalhankel1: complexSphericalHankel1,
  sphericalhankel2: complexSphericalHankel2,
  sphericalbesseli: complexSphericalBesselI,
  sphericalbesselk: complexSphericalBesselK,
};
const REAL: Record<string, (n: number, x: number) => number> = {
  sphericalbesselj,
  sphericalbessely,
  sphericalbesseli,
  sphericalbesselk,
};

const abs = (z: Complex): number => Math.hypot(z.re, z.im);
const dist = (a: Complex, b: Complex): number => Math.hypot(a.re - b.re, a.im - b.im);
const mul = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});

function region(x: number, y: number): string {
  const r = Math.hypot(x, y);
  if (y === 0) return 'real axis';
  if (r <= 1) return '|z| ≤ 1';
  if (r <= 10) return '1 < |z| ≤ 10';
  return '10 < |z| ≤ 43';
}

test('Spherical Bessel kernels, JS complex: against mpmath, by function and region', t => {
  const worst: Record<string, number> = {};
  for (const [name, n, x, y, re, im, s] of ROWS) {
    const e = dist(COMPLEX[name](n, { re: x, im: y }), { re, im }) / s;
    const k = `${name}, ${region(x, y)}`;
    if (!(e <= (worst[k] ?? 0))) worst[k] = e;
  }
  let overall = 0;
  for (const k of Object.keys(worst).sort()) {
    t.comment(`${k}: ${worst[k].toExponential(1)}`);
    overall = Math.max(overall, worst[k]);
  }
  // Measured 1.1e-14 (h⁽²⁾₁ at x = 40, two Miller-normalized j's).
  t.ok(
    overall <= 3e-14,
    `max error ${overall.toExponential(2)} ≤ 3e-14 over ${ROWS.length} values`
  );
  t.end();
});

test('Spherical Bessel kernels, JS real: against mpmath on the whole real axis', t => {
  const worst: Record<string, number> = {};
  let count = 0;
  let imaginary = 0;
  for (const [name, n, x, y, re, im, s] of ROWS) {
    if (y !== 0 || !REAL[name]) continue;
    imaginary = Math.max(imaginary, Math.abs(im) / s);
    const e = Math.abs(REAL[name](n, x) - re) / s;
    count++;
    if (!(e <= (worst[name] ?? 0))) worst[name] = e;
  }
  let overall = 0;
  for (const k of Object.keys(worst).sort()) {
    t.comment(`${k}(real): ${worst[k].toExponential(1)}`);
    overall = Math.max(overall, worst[k]);
  }
  t.ok(imaginary < 1e-40, 'the reference is real on the whole axis (no cut)');
  // Measured 1.7e-15.
  t.ok(overall <= 1e-14, `max error ${overall.toExponential(2)} ≤ 1e-14 over ${count} values`);
  t.end();
});

test('Spherical Bessel kernels: the real kernels agree with the complex ones', t => {
  let worst = 0;
  for (const n of [0, 1, 4, 13]) {
    for (let x = -40.3; x < 45; x += 0.37) {
      const size = abs(complexSphericalHankel1(n, { re: x, im: 0 }));
      for (const name of Object.keys(REAL)) {
        const r = REAL[name](n, x);
        const z = COMPLEX[name](n, { re: x, im: 0 });
        const s =
          name === 'sphericalbesseli'
            ? abs(complexSphericalHankel2(n, { re: 0, im: Math.abs(x) }))
            : name === 'sphericalbesselk'
              ? Math.exp(Math.abs(x) - x) * sphericalbesselk(n, Math.abs(x))
              : size;
        worst = Math.max(worst, Math.abs(r - z.re) / s, Math.abs(z.im) / s);
      }
    }
  }
  t.ok(worst < 2e-14, `max difference ${worst.toExponential(2)}`);
  t.end();
});

test('Spherical Bessel kernels: cross products off the axis (DLMF 10.50.1)', t => {
  // j_{n+1} y_n − j_n y_{n+1} = 1/z²;  i_n k_{n+1} + i_{n+1} k_n = π/(2z²).
  let worstJY = 0;
  let worstIK = 0;
  for (const n of [0, 3, 9]) {
    for (let x = -25; x <= 25; x += 1.7) {
      for (let y = -12; y <= 12; y += 1.3) {
        const z = { re: x, im: y };
        const d = (x * x + y * y) ** 2;
        const inv2 = { re: (x * x - y * y) / d, im: (-2 * x * y) / d };
        const j0 = complexSphericalBesselJ(n, z);
        const j1 = complexSphericalBesselJ(n + 1, z);
        const y0 = complexSphericalBesselY(n, z);
        const y1 = complexSphericalBesselY(n + 1, z);
        const a = mul(j1, y0);
        const b = mul(j0, y1);
        const size = (abs(j0) + abs(y0)) * (abs(j1) + abs(y1));
        worstJY = Math.max(worstJY, dist({ re: a.re - b.re, im: a.im - b.im }, inv2) / size);
        const i0 = complexSphericalBesselI(n, z);
        const i1 = complexSphericalBesselI(n + 1, z);
        const k0 = complexSphericalBesselK(n, z);
        const k1 = complexSphericalBesselK(n + 1, z);
        const p = mul(i0, k1);
        const q = mul(i1, k0);
        const sizeIK = abs(i0) * abs(k1) + abs(i1) * abs(k0);
        const want = { re: (Math.PI / 2) * inv2.re, im: (Math.PI / 2) * inv2.im };
        worstIK = Math.max(worstIK, dist({ re: p.re + q.re, im: p.im + q.im }, want) / sizeIK);
      }
    }
  }
  t.ok(worstJY < 1e-13, `j, y: ${worstJY.toExponential(2)}`);
  t.ok(worstIK < 1e-13, `i, k: ${worstIK.toExponential(2)}`);
  t.end();
});

test('Spherical Bessel kernels: orders, zero, closed forms', t => {
  t.ok(Number.isNaN(sphericalbesselj(0.5, 1)), 'a non-integer order is NaN');
  t.ok(Number.isNaN(sphericalbesselj(-1, 1)), 'a negative order is NaN');
  t.ok(Number.isNaN(complexSphericalBesselY(-2, { re: 1, im: 1 }).re), 'complex too');
  t.equal(sphericalbesselj(0, 0), 1, 'j₀(0) = 1');
  t.equal(sphericalbesselj(3, 0), 0, 'j₃(0) = 0');
  t.equal(sphericalbesseli(0, 0), 1, 'i₀(0) = 1');
  t.equal(sphericalbessely(2, 0), -Infinity, 'y₂(0) = −∞');
  t.equal(sphericalbesselk(1, 0), Infinity, 'k₁(0) = +∞');
  for (const x of [0.3, 2.5, -7.1]) {
    const near = (a: number, b: number) => Math.abs(a - b) <= 4e-16 * Math.max(1, Math.abs(b));
    t.ok(near(sphericalbesselj(0, x), Math.sin(x) / x), `j₀(${x}) = sin x / x`);
    t.ok(near(sphericalbessely(0, x), -Math.cos(x) / x), `y₀(${x}) = −cos x / x`);
    t.ok(near(sphericalbesseli(0, x), Math.sinh(x) / x), `i₀(${x}) = sinh x / x`);
    t.ok(near(sphericalbesselk(0, x), ((Math.PI / 2) * Math.exp(-x)) / x), `k₀(${x})`);
    t.equal(sphericalbesselj(3, -x), -sphericalbesselj(3, x), `j₃(−x) = −j₃(x) at ${x}`);
    t.equal(sphericalbessely(2, -x), -sphericalbessely(2, x), `y₂(−x) = −y₂(x) at ${x}`);
  }
  t.end();
});

// ── WGSL ────────────────────────────────────────────────────────────

function closure(helper: WgslHelper): WgslHelper[] {
  const out: WgslHelper[] = [];
  const visit = (h: WgslHelper): void => {
    if (out.includes(h)) return;
    for (const d of h.deps ?? []) visit(d);
    out.push(h);
  };
  visit(helper);
  return out;
}

function wgslModule(helper: WgslHelper, complex: boolean, round: (x: number) => number) {
  const ty = complex ? 'vec2<f32>' : 'f32';
  const src = `${closure(helper)
    .map(h => h.wgsl)
    .join('\n\n')}\nfn __f(a0: f32, a1: ${ty}) -> ${ty} { return ${helper.name}(a0, a1); }\n`;
  return parseWgsl(src, round);
}

/** The table's points, at f32, with the rows' sizes recomputed there by the JS. */
const POINTS: Array<[number, number, number]> = [];
{
  const seen = new Set<string>();
  for (const [, n, x, y] of ROWS) {
    const p: [number, number, number] = [n, Math.fround(x), Math.fround(y)];
    const k = p.join(',');
    if (!seen.has(k)) {
      seen.add(k);
      POINTS.push(p);
    }
  }
}

function sizeAt(name: string, n: number, z: Complex): number {
  if (name === 'sphericalbesseli') {
    const w = { re: -z.im, im: z.re };
    return Math.max(abs(complexSphericalHankel1(n, w)), abs(complexSphericalHankel2(n, w)));
  }
  if (name === 'sphericalbesselk') {
    const r = abs(z);
    return Math.exp(r - z.re) * sphericalbesselk(n, r);
  }
  return Math.max(abs(complexSphericalHankel1(n, z)), abs(complexSphericalHankel2(n, z)));
}

const F32_MIN = 1e-30;
const F32_MAX = 1e38;
/**
 * Tolerances on error / (1 + |z|). f32: the shader as run. f64: the
 * shader's own algorithm, whose e^x (a degree-9 polynomial after
 * reduction) and three-part 2π reduction are f32-grade (measured 2.1e-12).
 */
const TOL32 = 4e-6;
const TOL64 = 1e-10;

for (const name of Object.keys(COMPLEX)) {
  test(`Spherical Bessel WGSL: ${name} agrees with the JS (f64 and f32)`, t => {
    const entry = SPHERICAL_BESSEL_WGSL[name];
    for (const [mode, round, tol] of [
      ['f64', (x: number) => x, TOL64],
      ['f32', Math.fround, TOL32],
    ] as const) {
      const cx = wgslModule(entry.complex, true, round);
      const re = entry.real ? wgslModule(entry.real, false, round) : null;
      let worst = 0;
      let worstReal = 0;
      let at = '';
      let compared = 0;
      for (const [n, x, y] of POINTS) {
        const z = { re: x, im: y };
        const ref = COMPLEX[name](n, z);
        const s = sizeAt(name, n, z);
        if (!(s > F32_MIN && s < F32_MAX) || !Number.isFinite(abs(ref))) continue;
        const [gr, gi] = cx.call2('__f', n, [x, y]);
        const e = dist({ re: gr, im: gi }, ref) / s / (1 + abs(z));
        compared++;
        if (!(e <= worst)) [worst, at] = [e, `n = ${n}, z = ${x} + ${y}i`];
        if (re && y === 0) {
          const r = re.call('__f', n, x);
          const er = Math.abs(r - ref.re) / s / (1 + Math.abs(x));
          if (!(er <= worstReal)) worstReal = er;
        }
      }
      t.ok(
        worst <= tol,
        `${mode} complex: error / (1 + |z|) ≤ ${tol.toExponential(1)} over ${compared} points (worst ${worst.toExponential(2)} at ${at})`
      );
      if (re) {
        t.ok(
          worstReal <= tol,
          `${mode} real: ≤ ${tol.toExponential(1)} (worst ${worstReal.toExponential(2)})`
        );
      }
    }
    t.end();
  });
}

test('Spherical Bessel WGSL: orders and zero', t => {
  const j = wgslModule(SPHERICAL_BESSEL_WGSL.sphericalbesselj.real!, false, Math.fround);
  const y = wgslModule(SPHERICAL_BESSEL_WGSL.sphericalbessely.real!, false, Math.fround);
  const k = wgslModule(SPHERICAL_BESSEL_WGSL.sphericalbesselk.real!, false, Math.fround);
  const cj = wgslModule(SPHERICAL_BESSEL_WGSL.sphericalbesselj.complex, true, Math.fround);
  t.ok(Number.isNaN(j.call('__f', 0.5, 1)), 'j_½ is NaN');
  t.ok(Number.isNaN(j.call('__f', -1, 1)), 'j₋₁ is NaN');
  t.ok(Number.isNaN(cj.call2('__f', 1.5, [1, 1])[0]), 'complex j_{3/2} is NaN');
  t.equal(j.call('__f', 0, 0), 1, 'j₀(0) = 1');
  t.equal(j.call('__f', 2, 0), 0, 'j₂(0) = 0');
  t.equal(y.call('__f', 0, 0), -Infinity, 'y₀(0) = −∞');
  t.equal(k.call('__f', 1, 0), Infinity, 'k₁(0) = +∞');
  t.end();
});

test('Spherical Bessel at large argument (ticket 1217)', t => {
  const real = {
    f64: (x: number) => x,
    f32: Math.fround,
  };
  for (const x of [1000, -1071, 2500, 1e6]) {
    for (const n of [0, 1, 7, 300, 990]) {
      // DLMF 10.50.1.
      const w =
        sphericalbesselj(n + 1, x) * sphericalbessely(n, x) -
        sphericalbesselj(n, x) * sphericalbessely(n + 1, x);
      t.ok(Math.abs(w * x * x - 1) < 1e-11, `j and y, n = ${n}, x = ${x}`);
      const z = complexSphericalBesselJ(n, { re: x, im: 0 });
      const size = Math.hypot(sphericalbesselj(n, x), sphericalbessely(n, x));
      t.ok(abs({ re: z.re - sphericalbesselj(n, x), im: z.im }) / size < 1e-11, 'complex agrees');
    }
  }
  for (const [mode, round] of Object.entries(real)) {
    for (const complex of [false, true]) {
      const { real: r, complex: c } = SPHERICAL_BESSEL_WGSL.sphericalbesselj;
      const f = wgslModule(complex ? c : r!, complex, round);
      for (const [n, x] of [
        [0, 1500],
        [5, 1500],
        [300, 2500],
      ]) {
        const got = complex ? f.call2('__f', n, [x, 0])[0] : f.call('__f', n, x);
        const size = Math.hypot(sphericalbesselj(n, x), sphericalbessely(n, x));
        const e = Math.abs(got - sphericalbesselj(n, x)) / size / x;
        t.ok(e < (mode === 'f64' ? 1e-12 : 4e-6), `${mode}, n = ${n}: ${e.toExponential(1)}`);
      }
    }
  }
  t.end();
});
