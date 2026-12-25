/**
 * Airy Ai, Ai′, Bi, Bi′ (ticket 1103): the kernels of
 * `src/numerics/airy.ts`, imported directly, with no registry.
 *
 * References: `airy-reference.json` beside this file, written once by
 * `scripts/airy-reference.py table` with mpmath (x on [−50, 40], and
 * z = r e^(iθ) for 20 radii up to 50 by 36 angles).
 *
 * Error is |got − ref| / max(|ref|, envelope): the envelope is the size
 * of the asymptotic form without its oscillation (e^(−Re ζ) for Ai, Ai′;
 * e^(|Re ζ|) for Bi, Bi′; times |z|^(∓¼)), so that zeros on the negative
 * axis and in the complex plane do not count as relative error.
 *
 * - JS (f64) against mpmath, real and complex.
 * - WGSL through `wgsl-eval.ts`: in f64 (the GPU parameter set: fewer
 *   nodes, earlier switches) against mpmath, and in f32 (with correctly
 *   rounded built-ins) against the JS at the f32-rounded input. The f32
 *   error grows with |ζ| = ⅔|z|^(3/2), because the phase of e^(−ζ) is an
 *   f32 number: it is stated as error / (1 + |ζ|).
 *
 * Each run prints its largest error per function and region.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import * as airy from '../../src/numerics/airy.js';
import { parseWgsl } from '../wgsl-eval.js';

interface C {
  re: number;
  im: number;
}
type Pair = airy.Pair;
interface Table {
  functions: string[];
  real: [number, Pair[]][];
  complex: [Pair, Pair[]][];
}

const TABLE: Table = JSON.parse(
  readFileSync(new URL('./airy-reference.json', import.meta.url), 'utf8')
);
const NAMES = TABLE.functions;
type Name = keyof typeof airy.AIRY_WGSL;

const REAL: Record<Name, (x: number) => number> = {
  airyai: airy.airyAi,
  airyaiprime: airy.airyAiPrime,
  airybi: airy.airyBi,
  airybiprime: airy.airyBiPrime,
};
const COMPLEX: Record<Name, (z: Pair) => Pair> = {
  airyai: airy.airyAiComplex,
  airyaiprime: airy.airyAiPrimeComplex,
  airybi: airy.airyBiComplex,
  airybiprime: airy.airyBiPrimeComplex,
};

/** The JS kernel: real on numbers, complex on `{ re, im }`. */
function js<F>(name: string, argType: 'real' | 'complex'): F {
  if (argType === 'real') return REAL[name as Name] as unknown as F;
  const f = COMPLEX[name as Name];
  return ((z: C): C => {
    const [re, im] = f([z.re, z.im]);
    return { re, im };
  }) as unknown as F;
}

/** The WGSL of `name` as a module: its helpers, then `fn __f`. */
function wgslSource(name: string, argType: 'real' | 'complex'): string {
  const w = airy.AIRY_WGSL[name as Name][argType];
  const t = argType === 'real' ? 'f32' : 'vec2<f32>';
  return `${Object.values(w.helpers).join('\n\n')}\nfn __f(a0: ${t}) -> ${t} { return ${w.name}(a0); }\n`;
}

function wgslComplex(name: string, round: (x: number) => number): (z: C) => C {
  const mod = parseWgsl(wgslSource(name, 'complex'), round);
  return z => {
    const [re, im] = mod.call2('__f', [z.re, z.im]);
    return { re, im };
  };
}

function wgslReal(name: string, round: (x: number) => number): (x: number) => number {
  const mod = parseWgsl(wgslSource(name, 'real'), round);
  return x => mod.call('__f', x);
}

const identity = (x: number): number => x;
const f32 = Math.fround;

/** |ζ| and Re ζ, ζ = ⅔ z^(3/2) (principal). */
function zeta(z: C): { abs: number; re: number } {
  const r = Math.hypot(z.re, z.im);
  const t = Math.atan2(z.im, z.re);
  const abs = (2 / 3) * r * Math.sqrt(r);
  return { abs, re: abs * Math.cos(1.5 * t) };
}

function envelope(kind: number, z: C): number {
  const r = Math.hypot(z.re, z.im);
  const { re } = zeta(z);
  const growth = kind < 2 ? Math.exp(-re) : Math.exp(Math.abs(re));
  return 0.3 * growth * Math.pow(1 + r, kind % 2 === 0 ? -0.25 : 0.25);
}

function err(kind: number, z: C, got: C, ref: C): number {
  const d = Math.hypot(got.re - ref.re, got.im - ref.im);
  return d / Math.max(Math.hypot(ref.re, ref.im), envelope(kind, z));
}

function region(z: C): string {
  if (z.im === 0) return z.re < 0 ? 'x < 0' : 'x ≥ 0';
  const r = Math.hypot(z.re, z.im);
  return r <= 3 ? '|z| ≤ 3' : r <= 10 ? '3 < |z| ≤ 10' : '|z| > 10';
}

class Worst {
  readonly by = new Map<string, { e: number; z: C }>();
  add(key: string, e: number, z: C): void {
    const w = this.by.get(key);
    if (!w || !(e <= w.e)) this.by.set(key, { e, z });
  }
  max(): { e: number; z: C } {
    let out = { e: 0, z: { re: 0, im: 0 } };
    for (const w of this.by.values()) if (!(w.e <= out.e)) out = w;
    return out;
  }
  report(t: test.Test, label: string): void {
    for (const [k, w] of this.by) {
      t.comment(
        `${label} ${k}: ${w.e.toExponential(2)} at ${w.z.re}${w.z.im ? ` + ${w.z.im}i` : ''}`
      );
    }
  }
}

const finite = (v: C): boolean => Number.isFinite(v.re) && Number.isFinite(v.im);
const big = (v: C): number => Math.hypot(v.re, v.im);

test('Airy, JS: real and complex against mpmath', t => {
  const worst = new Worst();
  NAMES.forEach((name, kind) => {
    const real = js<(x: number) => number>(name, 'real');
    const cx = js<(z: C) => C>(name, 'complex');
    for (const [x, vals] of TABLE.real) {
      const ref = { re: vals[kind][0], im: 0 };
      const z = { re: x, im: 0 };
      worst.add(`${name} real ${region(z)}`, err(kind, z, { re: real(x), im: 0 }, ref), z);
      worst.add(`${name} complex ${region(z)}`, err(kind, z, cx(z), ref), z);
    }
    for (const [[re, im], vals] of TABLE.complex) {
      const z = { re, im };
      const ref = { re: vals[kind][0], im: vals[kind][1] };
      worst.add(`${name} complex ${region(z)}`, err(kind, z, cx(z), ref), z);
    }
  });
  worst.report(t, 'JS');
  const m = worst.max();
  t.ok(m.e <= 5e-13, `JS max error ${m.e.toExponential(2)} ≤ 5e-13 (at ${m.z.re} + ${m.z.im}i)`);
  t.end();
});

test('Airy, JS: values, symmetry and the Wronskian', t => {
  const [ai, aip, bi, bip] = NAMES.map(n => js<(x: number) => number>(n, 'real'));
  const [cai, caip, cbi, cbip] = NAMES.map(n => js<(z: C) => C>(n, 'complex'));
  t.ok(Math.abs(ai(0) - 0.3550280538878172) < 1e-16, 'Ai(0)');
  t.ok(Math.abs(bip(0) - 0.4482883573538264) < 1e-15, 'Bi′(0)');
  // The first zeros of Ai and Ai′.
  t.ok(Math.abs(ai(-2.338107410459767)) < 1e-15, 'Ai(a₁) = 0');
  t.ok(Math.abs(ai(-20.537332907677566)) < 1e-12, 'Ai(a₂₀) = 0');
  t.ok(Math.abs(aip(-1.018792971647471)) < 1e-15, 'Ai′(a′₁) = 0');
  // W{Ai, Bi} = 1/π, on both sides and in the plane.
  let w = 0;
  for (const x of [-50, -30.5, -7, -2.9, -1, 0, 1, 2.6, 7.9, 8.1, 20]) {
    w = Math.max(w, Math.abs((ai(x) * bip(x) - aip(x) * bi(x)) * Math.PI - 1));
  }
  t.ok(w < 1e-12, `real Wronskian to ${w.toExponential(2)}`);
  let wc = 0;
  for (const r of [0.5, 2, 3.9, 6, 9, 15]) {
    for (let k = -6; k <= 6; k++) {
      const z = { re: r * Math.cos((k * Math.PI) / 6.5), im: r * Math.sin((k * Math.PI) / 6.5) };
      const a = cai(z);
      const ap = caip(z);
      const b = cbi(z);
      const bp = cbip(z);
      const wr = a.re * bp.re - a.im * bp.im - (ap.re * b.re - ap.im * b.im);
      const wi = a.re * bp.im + a.im * bp.re - (ap.re * b.im + ap.im * b.re);
      const scale = Math.max(1, big(a) * big(bp), big(ap) * big(b));
      wc = Math.max(wc, Math.hypot(wr - 1 / Math.PI, wi) / scale);
    }
  }
  t.ok(wc < 1e-13, `complex Wronskian to ${wc.toExponential(2)}`);
  const z = { re: -3.2, im: 1.7 };
  const zb = { re: -3.2, im: -1.7 };
  t.deepEqual(cai(zb), { re: cai(z).re, im: -cai(z).im }, 'Ai(z̄) = conj Ai(z)');
  t.equal(ai(-Infinity) === ai(-Infinity), false, 'Ai(−∞) is NaN (no limit)');
  t.ok(Number.isNaN(ai(NaN)), 'Ai(NaN) is NaN');
  t.end();
});

test('Airy, WGSL in f64: the GPU parameter set against mpmath', t => {
  const worst = new Worst();
  NAMES.forEach((name, kind) => {
    const real = wgslReal(name, identity);
    const cx = wgslComplex(name, identity);
    for (const [x, vals] of TABLE.real) {
      const z = { re: x, im: 0 };
      const ref = { re: vals[kind][0], im: 0 };
      if (big(ref) > 1e30 || envelope(kind, z) < 1e-30) continue;
      worst.add(`${name} real ${region(z)}`, err(kind, z, { re: real(x), im: 0 }, ref), z);
    }
    for (const [[re, im], vals] of TABLE.complex) {
      const z = { re, im };
      const ref = { re: vals[kind][0], im: vals[kind][1] };
      // Outside f32's range: the GPU form overflows or flushes, by design.
      if (big(ref) > 1e30 || envelope(kind, z) < 1e-30) continue;
      worst.add(`${name} complex ${region(z)}`, err(kind, z, cx(z), ref), z);
    }
  });
  worst.report(t, 'WGSL f64');
  const m = worst.max();
  t.ok(m.e <= 1e-8, `max error ${m.e.toExponential(2)} ≤ 1e-8 (at ${m.z.re} + ${m.z.im}i)`);
  t.end();
});

test('Airy, WGSL in f32: against the JS at the f32 input', t => {
  const worst = new Worst();
  const worstNear = new Worst();
  let compared = 0;
  NAMES.forEach((name, kind) => {
    const real = wgslReal(name, f32);
    const cx = wgslComplex(name, f32);
    const refReal = js<(x: number) => number>(name, 'real');
    const refCx = js<(z: C) => C>(name, 'complex');
    const points: [C, boolean][] = [
      ...TABLE.real.map(([x]) => [{ re: f32(x), im: 0 }, true] as [C, boolean]),
      ...TABLE.complex.map(([[re, im]]) => [{ re: f32(re), im: f32(im) }, false] as [C, boolean]),
    ];
    for (const [z, isReal] of points) {
      const ref = isReal ? { re: refReal(z.re), im: 0 } : refCx(z);
      // Outside f32's range the shader overflows or flushes, by design.
      if (!finite(ref) || big(ref) > 1e30 || envelope(kind, z) < 1e-30) continue;
      const got = isReal ? { re: real(z.re), im: 0 } : cx(z);
      const e = err(kind, z, got, ref);
      const key = `${name} ${isReal ? 'real' : 'complex'} ${region(z)}`;
      worst.add(key, e / (1 + zeta(z).abs), z);
      if (Math.hypot(z.re, z.im) <= 10) worstNear.add(key, e, z);
      compared++;
    }
  });
  worstNear.report(t, 'WGSL f32 (|z| ≤ 10, plain)');
  worst.report(t, 'WGSL f32 (error / (1 + |ζ|))');
  t.ok(compared > 3000, `${compared} points compared`);
  const near = worstNear.max();
  t.ok(
    near.e <= 1.2e-5,
    `|z| ≤ 10: max error ${near.e.toExponential(2)} ≤ 1.2e-5 (at ${near.z.re} + ${near.z.im}i)`
  );
  const m = worst.max();
  t.ok(
    m.e <= 1.2e-6,
    `max error / (1 + |ζ|) ${m.e.toExponential(2)} ≤ 1.2e-6 (at ${m.z.re} + ${m.z.im}i)`
  );
  t.end();
});
