/**
 * The Faddeeva kernels (tickets 1100, 1130), `./faddeeva.ts`, alone: no
 * registry, nothing of Versiera but the test's WGSL evaluator.
 *
 * Every function against the mpmath table `faddeeva.reference.json`
 * (generated once by `scripts/generate-faddeeva-references.py`; no
 * Python here), region by region: the JS (f64), and the WGSL text
 * through `test/wgsl-eval.ts` in f64 (the approximation itself) and f32
 * (what the shader computes, with correctly rounded built-ins). Each
 * prints its worst error per region.
 *
 * Error is |got − ref| / max(|ref|, 1e-3). Below the floor relative
 * error stops meaning anything: the functions have complex zeros (erfc,
 * w and the Fresnel integrals in the plane; erf at 0 only), near which
 * the algorithms keep absolute accuracy, as any does that subtracts.
 * Every error is also divided by 1 + |z|²/16: the phase of e^(−z²),
 * about |z|² in size, is a float, so its rounding (2^-53 or 2^-24 of
 * |z|²) is the family's condition far out. f32 runs compare where |ref|
 * is inside f32's range, against the JS at the f32-rounded input, so
 * input rounding is not counted.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import { parseWgsl } from '../../test/wgsl-eval.js';
import {
  type Pair,
  WGSL,
  WGSL_ENTRY,
  dawson,
  dawsonReal,
  erf,
  erfc,
  erfcxPos,
  erfi,
  erfiReal,
  faddeeva,
  fresnelC,
  fresnelReal,
  fresnelS,
  wgslClosure,
} from './faddeeva.js';

type Fn = (z: Pair) => Pair;
type Rows = [number, number, number, number][];

const TABLE = JSON.parse(
  readFileSync(new URL('./faddeeva.reference.json', import.meta.url), 'utf8')
) as Record<string, Record<string, Rows>>;

const NAMES = ['faddeeva', 'erf', 'erfc', 'fresnelc', 'fresnels', 'erfi', 'dawson'] as const;
type Name = (typeof NAMES)[number];

const JS: Record<Name, Fn> = {
  faddeeva,
  erf,
  erfc,
  fresnelc: fresnelC,
  fresnels: fresnelS,
  erfi,
  dawson,
};

const ENTRY: Record<Name, string> = {
  faddeeva: WGSL_ENTRY.faddeeva,
  erf: WGSL_ENTRY.erf,
  erfc: WGSL_ENTRY.erfc,
  fresnelc: WGSL_ENTRY.fresnelC,
  fresnels: WGSL_ENTRY.fresnelS,
  erfi: WGSL_ENTRY.erfi,
  dawson: WGSL_ENTRY.dawson,
};

/**
 * Stated bounds, each the measured worst over every region with some
 * margin: JS (f64), and the WGSL's f64 and f32 runs.
 */
const BOUNDS: Record<Name, { js: number; w64: number; w32: number }> = {
  // Measured 4.9e-15, 2.7e-7, 1.3e-6.
  faddeeva: { js: 2e-14, w64: 5e-7, w32: 3e-6 },
  // Measured 4.7e-15, 2.7e-7, 2.0e-6 (erf and erfc).
  erf: { js: 2e-14, w64: 5e-7, w32: 3e-6 },
  erfc: { js: 2e-14, w64: 5e-7, w32: 3e-6 },
  // Measured 8.9e-15, 3.2e-7, 4.3e-6: the phase πz²/2 is π/2 larger.
  fresnelc: { js: 2e-14, w64: 5e-7, w32: 8e-6 },
  fresnels: { js: 2e-14, w64: 5e-7, w32: 8e-6 },
  // Measured 4.3e-15, 2.8e-7, 1.4e-6: erf's, on the rotated argument.
  erfi: { js: 2e-14, w64: 5e-7, w32: 3e-6 },
  // Measured 4.3e-15, 2.8e-7, 1.3e-6.
  dawson: { js: 2e-14, w64: 5e-7, w32: 3e-6 },
};
const FLOOR = 1e-3;

function wgslModule(
  entry: string,
  param: string,
  round: (x: number) => number,
  result = 'vec2<f32>'
) {
  const helpers = wgslClosure(entry).map(h => WGSL[h]);
  return parseWgsl(
    `${helpers.join('\n\n')}\nfn __f(a0: ${param}) -> ${result} { return ${entry}(a0); }\n`,
    round
  );
}

function wgsl(name: Name, round: (x: number) => number): Fn {
  const mod = wgslModule(ENTRY[name], 'vec2<f32>', round);
  return z => mod.call2('__f', z);
}

const abs = (z: Pair): number => Math.hypot(z[0], z[1]);
const dist = (a: Pair, b: Pair): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const F32_MAX = 3.4e38;
const F32_MIN = 1.2e-38;

interface Worst {
  e: number;
  at: string;
  n: number;
}

/** Worst error of `f` per region of `name`'s table. */
function measure(name: Name, f: Fn, mode: 'f64' | 'f32'): Record<string, Worst> {
  const out: Record<string, Worst> = {};
  for (const [region, rows] of Object.entries(TABLE[name])) {
    const w: Worst = { e: 0, at: '', n: 0 };
    for (const [x0, y0, rr, ri] of rows) {
      let z: Pair = [x0, y0];
      let ref: Pair = [rr, ri];
      if (mode === 'f32') {
        z = [Math.fround(x0), Math.fround(y0)];
        ref = JS[name](z);
        const m = abs(ref);
        if (!(m < F32_MAX / 4 && m > F32_MIN * 1e6)) continue;
      }
      const scale = Math.max(abs(ref), FLOOR) * (1 + (z[0] * z[0] + z[1] * z[1]) / 16);
      const e = dist(f(z), ref) / scale;
      w.n++;
      if (!(e <= w.e)) [w.e, w.at] = [e, `${z[0]} + ${z[1]}i`];
    }
    out[region] = w;
  }
  return out;
}

function report(t: test.Test, label: string, worst: Record<string, Worst>, tol: number) {
  let max = 0;
  for (const [region, w] of Object.entries(worst)) {
    t.comment(`${label} ${region}: ${w.e.toExponential(2)} over ${w.n} points (at ${w.at})`);
    max = Math.max(max, w.e);
  }
  t.ok(max <= tol, `${label}: worst ${max.toExponential(2)} ≤ ${tol.toExponential(1)}`);
}

for (const name of NAMES) {
  test(`faddeeva kernels: ${name}, JS (f64) against mpmath`, t => {
    report(t, `${name} JS`, measure(name, JS[name], 'f64'), BOUNDS[name].js);
    t.end();
  });
}

for (const name of NAMES) {
  test(`faddeeva kernels: ${name}, WGSL (f64 and f32) against mpmath`, t => {
    report(
      t,
      `${name} WGSL f64`,
      measure(
        name,
        wgsl(name, x => x),
        'f64'
      ),
      BOUNDS[name].w64
    );
    report(t, `${name} WGSL f32`, measure(name, wgsl(name, Math.fround), 'f32'), BOUNDS[name].w32);
    t.end();
  });
}

test('faddeeva kernels: symmetries, and erf exactly real on ℝ', t => {
  let im = 0;
  for (let x = -6; x <= 6; x += 0.01) im = Math.max(im, Math.abs(erf([x, 0])[1]));
  t.equal(im, 0, 'erf(x + 0i) is real');
  let sym = 0;
  for (let x = -5; x <= 5; x += 0.7) {
    for (let y = -5; y <= 5; y += 0.7) {
      const a = erf([x, y]);
      const b = erf([x, -y]);
      const n = erf([-x, -y]);
      sym = Math.max(sym, dist(a, [b[0], -b[1]]), dist(a, [-n[0], -n[1]]));
      const ci = fresnelC([-y, x]);
      const cc = fresnelC([x, y]);
      // C(iz) = i C(z).
      sym = Math.max(sym, dist(ci, [-cc[1], cc[0]]) / Math.max(1, abs(cc)));
    }
  }
  t.ok(
    sym < 1e-13,
    `erf(z̄) = conj erf(z), erf(−z) = −erf(z), C(iz) = iC(z) (worst ${sym.toExponential(2)})`
  );
  t.end();
});

test('faddeeva kernels: the real Fresnel kernel, JS and WGSL (f64, f32)', t => {
  // Against the complex kernels on ℝ, which the table checks.
  const mods = {
    f64: wgslModule(WGSL_ENTRY.fresnelReal, 'f32', x => x),
    f32: wgslModule(WGSL_ENTRY.fresnelReal, 'f32', Math.fround),
  };
  // Measured 1.1e-15 (JS), 3.9e-12 (WGSL f64, w with N = 16), 1.3e-7 (f32).
  const tols = { js: 5e-15, f64: 5e-7, f32: 1e-6 };
  const worst = { js: 0, f64: 0, f32: 0 };
  const xs: number[] = [0, 1e-20, -1e-20, 1.2, -1.2, 1e3, -1e3];
  for (let i = -3000; i <= 3000; i++) xs.push(Math.fround(i / 100 + 0.0031));
  for (const x of xs) {
    const ref: Pair = [fresnelC([x, 0])[0], fresnelS([x, 0])[0]];
    const scale = 1 + (x * x) / 16;
    worst.js = Math.max(worst.js, dist(fresnelReal(x), ref) / scale);
    for (const m of ['f64', 'f32'] as const) {
      worst[m] = Math.max(worst[m], dist(mods[m].call2('__f', x), ref) / scale);
    }
  }
  for (const k of ['js', 'f64', 'f32'] as const) {
    t.ok(
      worst[k] <= tols[k],
      `${k}: |error| / (1 + x²/16) ≤ ${tols[k].toExponential(1)} on [−30, 30] (worst ${worst[k].toExponential(2)})`
    );
  }
  t.end();
});

test('faddeeva kernels: the real erfcx kernel, JS and WGSL (f64, f32)', t => {
  // erfcx(y) = w(iy), against the complex kernel on the imaginary axis,
  // which the table checks; relative error (erfcx > 0).
  const mods = {
    f64: wgslModule(WGSL_ENTRY.erfcxPos, 'f32', x => x, 'f32'),
    f32: wgslModule(WGSL_ENTRY.erfcxPos, 'f32', Math.fround, 'f32'),
  };
  // Measured 6.5e-16 (JS, the same N = 40), 3.3e-10 (WGSL f64, N = 18,
  // L = 4), 2.5e-7 (f32).
  const tols = { js: 2e-15, f64: 2e-9, f32: 4e-7 };
  const worst = { js: 0, f64: 0, f32: 0 };
  const ys: number[] = [0, 1e-30, 1e-8, 1e3, 1e6, 1e20];
  for (let i = 0; i <= 4000; i++) ys.push(Math.fround(i / 200 + 0.0031));
  for (const y of ys) {
    const ref = faddeeva([0, y])[0];
    worst.js = Math.max(worst.js, Math.abs(erfcxPos(y) - ref) / ref);
    for (const m of ['f64', 'f32'] as const) {
      worst[m] = Math.max(worst[m], Math.abs(mods[m].call('__f', y) - ref) / ref);
    }
  }
  for (const k of ['js', 'f64', 'f32'] as const) {
    t.ok(
      worst[k] <= tols[k],
      `${k}: relative error ≤ ${tols[k].toExponential(1)} on [0, 20] and far out (worst ${worst[k].toExponential(2)})`
    );
  }
  t.end();
});

test('faddeeva kernels: the real erfi and Dawson kernels, JS and WGSL (f64, f32), against mpmath', t => {
  // Every real point of the erfi and dawson tables (the dense "real line"
  // region, from 1e-300 to 1e300, and the real axis), relative error
  // divided by 1 + x²/16 as above (erfi(x)'s condition is 2x², F's is 1).
  const REAL: Record<'erfi' | 'dawson', { js: (x: number) => number; entry: string }> = {
    erfi: { js: erfiReal, entry: WGSL_ENTRY.erfiReal },
    dawson: { js: dawsonReal, entry: WGSL_ENTRY.dawsonReal },
  };
  // Measured 4.3e-15 (JS, N = 40), 4.3e-9 (WGSL f64, N = 20, L = 4),
  // 4.1e-7 and 2.9e-7 (f32: Clenshaw's rounding near |x| = 1.4).
  const tols = {
    erfi: { js: 1e-14, f64: 1e-8, f32: 1e-6 },
    dawson: { js: 1e-14, f64: 1e-8, f32: 8e-7 },
  };
  for (const name of ['erfi', 'dawson'] as const) {
    const mods = {
      f64: wgslModule(REAL[name].entry, 'f32', x => x, 'f32'),
      f32: wgslModule(REAL[name].entry, 'f32', Math.fround, 'f32'),
    };
    const worst = { js: [0, 0], f64: [0, 0], f32: [0, 0] };
    let n = 0;
    for (const rows of Object.values(TABLE[name])) {
      for (const [x, y, ref] of rows) {
        if (y !== 0) continue;
        n++;
        const scale = (r: number, z: number) => Math.abs(r) * (1 + (z * z) / 16);
        const e = Math.abs(REAL[name].js(x) - ref) / scale(ref, x);
        if (!(e <= worst.js[0])) worst.js = [e, x];
        for (const m of ['f64', 'f32'] as const) {
          // f32: against the JS at the f32-rounded input. Both where the
          // value is inside f32's range (the WGSL gives ∞ past erfi(10)).
          const xf = m === 'f32' ? Math.fround(x) : x;
          const r = m === 'f32' ? REAL[name].js(xf) : ref;
          if (!(Math.abs(r) < F32_MAX / 4 && Math.abs(r) > F32_MIN * 1e6)) continue;
          const em = Math.abs(mods[m].call('__f', xf) - r) / scale(r, xf);
          if (!(em <= worst[m][0])) worst[m] = [em, xf];
        }
      }
    }
    for (const k of ['js', 'f64', 'f32'] as const) {
      t.ok(
        worst[k][0] <= tols[name][k],
        `${name} real ${k}: ≤ ${tols[name][k].toExponential(1)} over ${n} points (worst ${worst[k][0].toExponential(2)} at ${worst[k][1]})`
      );
    }
  }
  // Overflow and the limits.
  t.equal(erfiReal(30), Infinity, 'erfi(30) overflows to ∞');
  t.equal(erfiReal(-Infinity), -Infinity, 'erfi(−∞) = −∞');
  t.equal(dawsonReal(Infinity), 0, 'F(∞) = 0');
  t.ok(Number.isNaN(erfiReal(NaN)) && Number.isNaN(dawsonReal(NaN)), 'NaN in, NaN out');
  t.equal(erfi([0.7, 0])[1], 0, 'erfi(x + 0i) is real');
  t.equal(dawson([0.7, 0])[1], 0, 'F(x + 0i) is real');
  t.end();
});
