/**
 * The integer-order Bessel kernels (ticket 1101), `src/numerics/bessel.ts`,
 * against mpmath (`bessel-reference.json`, made by `bessel-reference.py`
 * beside this file). Imports only the numerics file, its table and the
 * WGSL evaluator.
 *
 * The error measure: for J, Y, H⁽¹⁾, H⁽²⁾ it is normwise,
 * |f − f_ref| / max(|H⁽¹⁾_n(z)|, |H⁽²⁾_n(z)|), the size of the
 * cylinder functions at z, so that a zero of J or Y on the real axis is
 * measured in absolute terms there and Y's exponentially small real part
 * on the imaginary axis is not asked of it. For I and K, which have no
 * zeros off the imaginary axis, it is relative: |f − f_ref| / |f_ref|.
 *
 * The WGSL is checked by running its text through `../wgsl-eval.ts`,
 * in f32 (each operation rounded; correctly rounded built-ins) against
 * the f64 JS at the same f32 input, divided by 1 + |z| because an f32
 * phase of size |z| carries a rounding of 2⁻²⁴|z|.
 */

import test from 'tape';
import {
  BESSEL_WGSL,
  type Complex,
  type WgslHelper,
  besseli,
  besselj,
  besselk,
  bessely,
  complexBesselI,
  complexBesselJ,
  complexBesselK,
  complexBesselY,
  complexHankel1,
  complexHankel2,
} from '../../src/numerics/bessel.js';
import { parseWgsl } from '../wgsl-eval.js';
import table from './bessel-reference.json' with { type: 'json' };
import zeros from './zeros-reference.json' with { type: 'json' };

type Row = [string, number, number, number, number, number];
const ROWS = table as Row[];

type CFn = (n: number, z: Complex) => Complex;
const COMPLEX: Record<string, CFn> = {
  besselj: complexBesselJ,
  bessely: complexBesselY,
  hankel1: complexHankel1,
  hankel2: complexHankel2,
  besseli: complexBesselI,
  besselk: complexBesselK,
};
const REAL: Record<string, (n: number, x: number) => number> = {
  besselj,
  bessely,
  besseli,
  besselk,
};
const NAMES = Object.keys(COMPLEX);

const abs = (z: Complex): number => Math.hypot(z.re, z.im);
const dist = (a: Complex, b: Complex): number => Math.hypot(a.re - b.re, a.im - b.im);
const key = (name: string, n: number, x: number, y: number): string => `${name}|${n}|${x}|${y}`;
const REF = new Map<string, Complex>(
  ROWS.map(([f, n, x, y, re, im]) => [key(f, n, x, y), { re, im }])
);
const modified = (name: string): boolean => name === 'besseli' || name === 'besselk';

/** The measure's denominator at (n, z) for `name`, from `h1`, `h2`, `ref`. */
function scaleOf(name: string, ref: Complex, h1?: Complex, h2?: Complex): number {
  if (modified(name) || !h1 || !h2) return abs(ref);
  return Math.max(abs(h1), abs(h2));
}

function region(z: Complex): string {
  const r = abs(z);
  if (z.im === 0) return 'real axis';
  if (r <= 1) return '|z| ≤ 1';
  if (r <= 2) return '1 < |z| ≤ 2';
  if (r <= 10) return '2 < |z| ≤ 10';
  return '10 < |z| ≤ 43';
}

test('Bessel kernels, JS complex: against mpmath, by function and region', t => {
  const worst: Record<string, number> = {};
  for (const [name, n, x, y, re, im] of ROWS) {
    const z = { re: x, im: y };
    const ref = { re, im };
    const s = scaleOf(
      name,
      ref,
      REF.get(key('hankel1', n, x, y)),
      REF.get(key('hankel2', n, x, y))
    );
    const e = dist(COMPLEX[name](n, z), ref) / s;
    const k = `${name}, ${region(z)}`;
    if (!(e <= (worst[k] ?? 0))) worst[k] = e;
  }
  let overall = 0;
  for (const k of Object.keys(worst).sort()) {
    t.comment(`${k}: ${worst[k].toExponential(1)}`);
    overall = Math.max(overall, worst[k]);
  }
  // Measured 7.8e-15 (I_n at |z| = 30 by Miller).
  t.ok(
    overall <= 3e-14,
    `max error ${overall.toExponential(2)} ≤ 3e-14 over ${ROWS.length} values`
  );
  t.end();
});

test('Bessel kernels, JS real: against mpmath on the real axis', t => {
  const worst: Record<string, number> = {};
  let count = 0;
  for (const [name, n, x, y, re, im] of ROWS) {
    if (y !== 0 || im !== 0 || !REAL[name]) continue;
    // Y and K are not real for x < 0: the real kernel returns NaN there.
    if (x < 0 && (name === 'bessely' || name === 'besselk')) continue;
    const ref = { re, im: 0 };
    const s = scaleOf(
      name,
      ref,
      REF.get(key('hankel1', n, x, y)),
      REF.get(key('hankel2', n, x, y))
    );
    const e = Math.abs(REAL[name](n, x) - re) / s;
    count++;
    if (!(e <= (worst[name] ?? 0))) worst[name] = e;
  }
  let overall = 0;
  for (const k of Object.keys(worst).sort()) {
    t.comment(`${k}(real): ${worst[k].toExponential(1)}`);
    overall = Math.max(overall, worst[k]);
  }
  // Measured 2.2e-15 (K₁₀ by upward recurrence).
  t.ok(overall <= 1e-14, `max error ${overall.toExponential(2)} ≤ 1e-14 over ${count} values`);
  t.end();
});

test('Bessel kernels: the real kernels agree with the complex ones on the axis', t => {
  let worst = 0;
  for (const n of [0, 1, 4, 13, -2]) {
    for (let x = 0.05; x < 45; x += 0.37) {
      for (const name of Object.keys(REAL)) {
        const r = REAL[name](n, x);
        const c = COMPLEX[name](n, { re: x, im: 0 });
        const s = modified(name)
          ? Math.abs(r)
          : Math.max(abs(complexHankel1(n, { re: x, im: 0 })), 1e-300);
        worst = Math.max(worst, Math.abs(r - c.re) / s);
      }
    }
  }
  t.ok(worst < 2e-14, `max difference ${worst.toExponential(2)}`);
  t.end();
});

test('Bessel kernels: Wronskians off the axis (an identity mpmath is not needed for)', t => {
  // J_{n+1} Y_n − J_n Y_{n+1} = 2/(πz); I_n K_{n+1} + I_{n+1} K_n = 1/z.
  let worstJY = 0;
  let worstIK = 0;
  for (const n of [0, 3, 9]) {
    for (let x = -25; x <= 25; x += 1.7) {
      for (let y = -12; y <= 12; y += 1.3) {
        const z = { re: x, im: y };
        const mul = (a: Complex, b: Complex): Complex => ({
          re: a.re * b.re - a.im * b.im,
          im: a.re * b.im + a.im * b.re,
        });
        const d = x * x + y * y;
        const inv = { re: x / d, im: -y / d };
        const j0 = complexBesselJ(n, z);
        const j1 = complexBesselJ(n + 1, z);
        const y0 = complexBesselY(n, z);
        const y1 = complexBesselY(n + 1, z);
        const a = mul(j1, y0);
        const b = mul(j0, y1);
        const w = { re: a.re - b.re, im: a.im - b.im };
        const size = (abs(j0) + abs(y0)) * (abs(j1) + abs(y1));
        worstJY = Math.max(
          worstJY,
          dist(w, { re: (2 / Math.PI) * inv.re, im: (2 / Math.PI) * inv.im }) / size
        );
        const i0 = complexBesselI(n, z);
        const i1 = complexBesselI(n + 1, z);
        const k0 = complexBesselK(n, z);
        const k1 = complexBesselK(n + 1, z);
        const p = mul(i0, k1);
        const q = mul(i1, k0);
        const sizeIK = abs(i0) * abs(k1) + abs(i1) * abs(k0);
        worstIK = Math.max(worstIK, dist({ re: p.re + q.re, im: p.im + q.im }, inv) / sizeIK);
      }
    }
  }
  t.ok(worstJY < 1e-13, `J, Y Wronskian: ${worstJY.toExponential(2)}`);
  t.ok(worstIK < 1e-13, `I, K Wronskian: ${worstIK.toExponential(2)}`);
  t.end();
});

test('Bessel kernels: orders, zero, the cut', t => {
  t.ok(Number.isNaN(besselj(0.5, 1)), 'J of a non-integer order is NaN');
  t.ok(Number.isNaN(complexBesselY(1.5, { re: 1, im: 1 }).re), 'complex Y too');
  t.equal(besselj(0, 0), 1, 'J₀(0) = 1');
  t.equal(besselj(3, 0), 0, 'J₃(0) = 0');
  t.equal(bessely(0, 0), -Infinity, 'Y₀(0) = −∞');
  t.equal(bessely(-1, 0), Infinity, 'Y₋₁(0) = +∞');
  t.equal(besselk(2, 0), Infinity, 'K₂(0) = +∞');
  t.ok(Number.isNaN(bessely(0, -1)), 'real Y(x < 0) is NaN (not real)');
  t.ok(Number.isNaN(besselk(0, -1)), 'real K(x < 0) is NaN (not real)');
  t.equal(besselj(-3, 2.5), -besselj(3, 2.5), 'J₋₃ = −J₃');
  t.equal(besselj(3, -2.5), -besselj(3, 2.5), 'J₃(−x) = −J₃(x)');
  t.equal(besseli(-2, 1.5), besseli(2, 1.5), 'I₋₂ = I₂');
  // The two sides of the cut, by DLMF 10.11.2: Y_n(−x ± i0) = (−1)ⁿ (Y_n(x) ± 2i J_n(x)).
  for (const n of [0, 1, 4]) {
    const x = 3.3;
    const sg = n % 2 ? -1 : 1;
    const up = complexBesselY(n, { re: -x, im: 0 });
    const down = complexBesselY(n, { re: -x, im: -1e-300 });
    const want = (s: number) => ({ re: sg * bessely(n, x), im: s * sg * 2 * besselj(n, x) });
    t.ok(dist(up, want(1)) < 1e-14, `Y_${n}(−x + 0i) is the upper side (arg z = π)`);
    t.ok(dist(down, want(-1)) < 1e-14, `Y_${n}(−x − 0i·ε) is the lower side`);
  }
  t.end();
});

// ── WGSL ────────────────────────────────────────────────────────────

/** `helper` and everything it calls, dependencies first. */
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

/** The table's points, at f32. */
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

const F32_MIN = 1e-30;
const F32_MAX = 1e38;

/**
 * f32 tolerances on error / (1 + |z|), measured: 1.5e-6 (Y, H at n = 20,
 * |z| ≈ 0.5, where the upward K recurrence multiplies a rounding of
 * K₀, K₁ by 20 steps); I 9.4e-7, K 1.5e-6, real K 6.8e-7 (K₀'s series at
 * x = 2 cancels a factor 20). f64 mode measures the shader algorithm's
 * own truncation, measured 2.5e-10: Temme's recurrence starts at
 * 8 + 80/|w| in the shader, for f32.
 */
const TOL32 = 4e-6;
const TOL64 = 1e-9;

for (const name of NAMES) {
  test(`Bessel WGSL: ${name} agrees with the JS (f64 and f32)`, t => {
    const entry = BESSEL_WGSL[name];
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
        const s = modified(name)
          ? abs(ref)
          : Math.max(abs(complexHankel1(n, z)), abs(complexHankel2(n, z)));
        if (!(s > F32_MIN && s < F32_MAX) || !Number.isFinite(abs(ref))) continue;
        const [gr, gi] = cx.call2('__f', n, [x, y]);
        const e = dist({ re: gr, im: gi }, ref) / s / (1 + abs(z));
        compared++;
        if (!(e <= worst)) [worst, at] = [e, `n = ${n}, z = ${x} + ${y}i`];
        if (re && y === 0 && !(x < 0 && (name === 'bessely' || name === 'besselk'))) {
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

test('Bessel WGSL: non-integer orders, zero, negative orders', t => {
  const j = wgslModule(BESSEL_WGSL.besselj.real!, false, Math.fround);
  const y = wgslModule(BESSEL_WGSL.bessely.real!, false, Math.fround);
  const k = wgslModule(BESSEL_WGSL.besselk.real!, false, Math.fround);
  const cj = wgslModule(BESSEL_WGSL.besselj.complex, true, Math.fround);
  t.ok(Number.isNaN(j.call('__f', 0.5, 1)), 'J_½ is NaN');
  t.ok(Number.isNaN(cj.call2('__f', 0.5, [1, 1])[0]), 'complex J_½ is NaN');
  t.equal(j.call('__f', 0, 0), 1, 'J₀(0) = 1');
  t.equal(y.call('__f', 0, 0), -Infinity, 'Y₀(0) = −∞');
  t.equal(k.call('__f', 1, 0), Infinity, 'K₁(0) = +∞');
  t.ok(Number.isNaN(y.call('__f', 0, -1)), 'Y(x < 0) is NaN');
  t.equal(j.call('__f', -3, 2.5), -j.call('__f', 3, 2.5), 'J₋₃ = −J₃');
  t.end();
});

// ── |z| ≥ 1000 (ticket 1217) ────────────────────────────────────────
//
// Miller's recurrence takes more than |z| steps and was once capped at
// 1200, which made J and Y noise past |z| ≈ 1070.

test('Bessel at large argument: J and Y against their power series', t => {
  for (const [n, x, j, y] of zeros.far as [number, number, number, number][]) {
    const size = Math.hypot(j, y);
    const ej = Math.abs(besselj(n, x) - j) / size;
    const ey = Math.abs(bessely(n, x) - y) / size;
    t.ok(
      ej < 3e-13 && ey < 3e-13,
      `n = ${n}, x = ${x}: ${ej.toExponential(1)}, ${ey.toExponential(1)}`
    );
  }
  t.end();
});

test('Bessel at large argument: the Wronskians, and what is not computed', t => {
  for (const x of [1000, 1071, 2500, 5e4, 1e7]) {
    for (const n of [0, 1, 7, 300, 990]) {
      // DLMF 10.5.2.
      const w = besselj(n + 1, x) * bessely(n, x) - besselj(n, x) * bessely(n + 1, x);
      const e = Math.abs((w * Math.PI * x) / 2 - 1);
      t.ok(e < 1e-11, `J and Y, n = ${n}, x = ${x}: ${e.toExponential(1)}`);
    }
  }
  const mul = (a: Complex, b: Complex) => ({
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  });
  for (const z of [
    { re: 1500, im: 3 },
    { re: -1500, im: 3 },
    { re: 4000, im: 100 },
  ]) {
    for (const n of [0, 1, 40, 900]) {
      // DLMF 10.5.3, over z: H comes from K, not from J.
      const a = mul(complexBesselJ(n + 1, z), complexHankel1(n, z));
      const b = mul(complexBesselJ(n, z), complexHankel1(n + 1, z));
      const w = mul({ re: a.re - b.re, im: a.im - b.im }, z);
      const e = dist({ re: (w.re * Math.PI) / 2, im: (w.im * Math.PI) / 2 }, { re: 0, im: 1 });
      t.ok(e < 1e-9, `J and H⁽¹⁾, n = ${n}, z = ${z.re} + ${z.im}i: ${e.toExponential(1)}`);
    }
  }
  t.equal(besselj(3000, 1000), 0, 'an order far above x is 0');
  t.ok(Number.isNaN(besselj(12000, 11000)), 'what neither method reaches is NaN, not noise');
  t.end();
});

test('Bessel WGSL at large argument', t => {
  for (const [round, tol] of [
    [(x: number) => x, 1e-9],
    [Math.fround, 4e-6],
  ] as const) {
    for (const name of ['besselj', 'bessely']) {
      const real = wgslModule(BESSEL_WGSL[name].real!, false, round);
      const complex = wgslModule(BESSEL_WGSL[name].complex, true, round);
      let worst = 0;
      for (const x of [1000, 1071, 2500, 40000]) {
        for (const n of [0, 1, 7, 300]) {
          const size = Math.hypot(besselj(n, x), bessely(n, x));
          const want = REAL[name](n, x);
          worst = Math.max(worst, Math.abs(real.call('__f', n, x) - want) / size / x);
          const [re] = complex.call2('__f', n, [x, 0]);
          worst = Math.max(worst, Math.abs(re - want) / size / x);
        }
      }
      t.ok(worst < tol, `${name}: error / x ${worst.toExponential(1)} ≤ ${tol}`);
    }
  }
  t.end();
});
