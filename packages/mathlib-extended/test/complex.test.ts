/**
 * Complex Γ and ζ (ticket 0297), `src/complex.ts`.
 *
 * JS (f64): ζ against stdlib's real ζ on the real axis, against an
 * independent f64 reference (Borwein's η series, 120 terms) off it, at
 * the first nontrivial zeros and the trivial ones; Γ against known
 * values, stdlib's real Γ and its recurrence.
 *
 * WGSL: the emitted text, helpers included, through `wgsl-eval.ts` in
 * f64 (the same algorithm: must match the JS to rounding) and f32 (what
 * the shader computes, with correctly rounded built-ins), over
 * −10 ≤ Re s ≤ 10, |Im s| ≤ 50, against the JS at the f32 input. The f32
 * error grows with |s|: the phase of every exponential, up to
 * |Im s| ln |Im s|, is an f32 number, so its rounding is 2^-24 of that
 * size. The measure is therefore error / (1 + |s|), relative to
 * max(|ζ|, 1) for ζ (which has zeros) and to |Γ| for Γ (which has none,
 * but leaves f32's range: points where |Γ| is outside it are skipped).
 */

import test from 'tape';
import { ZETA_MAX_HEIGHT } from '../src/complex.js';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { OperationRegistry, createBuiltinRealLibrary } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';
import { ERF_CHECKED } from './complex-erf.test.js';
import { AIRY_NAMES } from './airy.test.js';

interface C {
  re: number;
  im: number;
}
type CFn = (z: C) => C;

const ops = createExtendedOperations();

function signature(name: string, argType: 'real' | 'complex') {
  const sig = ops.find(o => o.name === name)?.signatures.find(s => s.argTypes[0] === argType);
  if (!sig) throw new Error(`the extended library registers no ${name}(${argType})`);
  return sig;
}

function js<F>(name: string, argType: 'real' | 'complex'): F {
  const impl = signature(name, argType).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return impl.evaluate as unknown as F;
}

const zeta = js<CFn>('riemannZeta', 'complex');
const gamma = js<CFn>('gamma', 'complex');
const realZeta = js<(x: number) => number>('riemannZeta', 'real');
const realGamma = js<(x: number) => number>('gamma', 'real');

/** The complex WGSL emit of `name` as `fn __f(a0: vec2<f32>) -> vec2<f32>`. */
function wgslSource(name: string): string {
  const impl = signature(name, 'complex').targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const out = impl.codegen('a0');
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  return `${helpers.join('\n\n')}\nfn __f(a0: vec2<f32>) -> vec2<f32> { return ${code}; }\n`;
}

function wgsl(name: string, round: (x: number) => number): CFn {
  const mod = parseWgsl(wgslSource(name), round);
  return z => {
    const [re, im] = mod.call2('__f', [z.re, z.im]);
    return { re, im };
  };
}

const abs = (z: C): number => Math.hypot(z.re, z.im);
const dist = (a: C, b: C): number => Math.hypot(a.re - b.re, a.im - b.im);
const cmul = (a: C, b: C): C => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});

/** The first five nontrivial zeros' heights. */
const ZEROS = [
  14.134725141734693, 21.022039638771556, 25.01085758014569, 30.424876125859512, 32.93506158773919,
];

/**
 * ζ by Borwein's accelerated alternating series for η (algorithm 2 of
 * Borwein 1991), an independent f64 reference for Re s ≥ ½. With 120
 * terms its error bound, 3(1 + 2|t|) e^(π|t|/2) / (3 + √8)^120, is below
 * 1e-55 for |t| ≤ 50, so f64 rounding is all that is left.
 */
function borweinZeta(s: C, n = 120): C {
  const d: number[] = [];
  let term = 1 / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    if (i > 0) term *= ((n + i - 1) * 4 * (n - i + 1)) / (2 * i * (2 * i - 1));
    sum += term;
    d.push(n * sum);
  }
  let acc: C = { re: 0, im: 0 };
  for (let k = 0; k < n; k++) {
    const w = (k % 2 ? -1 : 1) * (d[k] - d[n]);
    const l = Math.log(k + 1);
    const m = Math.exp(-s.re * l);
    acc = { re: acc.re + w * m * Math.cos(s.im * l), im: acc.im - w * m * Math.sin(s.im * l) };
  }
  const eta = { re: -acc.re / d[n], im: -acc.im / d[n] };
  const p = Math.exp((1 - s.re) * Math.LN2);
  const den = { re: 1 - p * Math.cos(s.im * Math.LN2), im: p * Math.sin(s.im * Math.LN2) };
  const dd = den.re * den.re + den.im * den.im;
  return {
    re: (eta.re * den.re + eta.im * den.im) / dd,
    im: (eta.im * den.re - eta.re * den.im) / dd,
  };
}

test('complex ζ, JS: the real axis matches stdlib', t => {
  let worst = 0;
  let worstIm = 0;
  for (let i = -2000; i <= 2000; i++) {
    const x = i / 100 + 0.003;
    const z = zeta({ re: x, im: 0 });
    const r = realZeta(x);
    worst = Math.max(worst, Math.abs(z.re - r) / Math.abs(r));
    worstIm = Math.max(worstIm, Math.abs(z.im) / Math.max(1, Math.abs(r)));
  }
  t.ok(worst < 1e-12, `relative error ≤ 1e-12 on [−20, 20] (worst ${worst.toExponential(2)})`);
  t.ok(worstIm < 1e-15, `imaginary part ≈ 0 (worst ${worstIm.toExponential(2)})`);
  t.equal(zeta({ re: 0, im: 0 }).re, -0.5, 'ζ(0) = −½');
  t.ok(Math.abs(zeta({ re: 2, im: 0 }).re - Math.PI ** 2 / 6) < 1e-15, 'ζ(2) = π²/6');
  t.ok(Math.abs(zeta({ re: -1, im: 0 }).re + 1 / 12) < 1e-15, 'ζ(−1) = −1/12');
  const pole = zeta({ re: 1, im: 0 });
  t.notOk(Number.isFinite(pole.re) && Number.isFinite(pole.im), 'ζ(1) is not finite (pole)');
  t.end();
});

test('complex ζ, JS: zeros', t => {
  for (const y of ZEROS) {
    const m = abs(zeta({ re: 0.5, im: y }));
    t.ok(m < 1e-10, `|ζ(½ + ${y.toFixed(4)}i)| = ${m.toExponential(2)} < 1e-10`);
    t.ok(abs(zeta({ re: 0.5, im: -y })) < 1e-10, `and at the conjugate`);
  }
  for (let k = 1; k <= 10; k++) {
    t.equal(abs(zeta({ re: -2 * k, im: 0 })), 0, `ζ(${-2 * k}) = 0`);
  }
  t.end();
});

test('complex ζ, JS: agrees with Borwein’s series off the axis', t => {
  let worst = 0;
  let at: number[] = [];
  for (let x = 0.5; x <= 10; x += 0.25) {
    for (let y = -50; y <= 50; y += 0.75) {
      // Borwein's η/(1 − 2^(1−s)) is 0/0 on Re s = 1 at y = 2πk/ln 2.
      if (Math.abs(x - 1) < 0.3) continue;
      const s = { re: x, im: y };
      const r = borweinZeta(s);
      const e = dist(zeta(s), r) / Math.max(1, abs(r));
      if (e > worst) [worst, at] = [e, [x, y]];
    }
  }
  t.ok(
    worst < 1e-11,
    `error ≤ 1e-11 for ½ ≤ Re s ≤ 10, |Im s| ≤ 50 (worst ${worst.toExponential(2)} at ${at})`
  );
  t.end();
});

test('complex Γ, JS: known values, the real axis, the recurrence', t => {
  const close = (a: C, b: C, tol: number) => dist(a, b) <= tol * abs(b);
  t.ok(
    close(gamma({ re: 0, im: 1 }), { re: -0.15494982830181067, im: -0.498015668118356 }, 1e-13),
    'Γ(i)'
  );
  t.ok(close(gamma({ re: 0.5, im: 0 }), { re: Math.sqrt(Math.PI), im: 0 }, 1e-14), 'Γ(½) = √π');
  t.ok(close(gamma({ re: 11, im: 0 }), { re: 3628800, im: 0 }, 1e-13), 'Γ(11) = 10!');
  for (const y of [0.5, 2, 7.5]) {
    const g = abs(gamma({ re: 0.5, im: y }));
    const want = Math.sqrt(Math.PI / Math.cosh(Math.PI * y));
    t.ok(Math.abs(g - want) < 1e-13 * want, `|Γ(½ + ${y}i)|² = π / cosh(π·${y})`);
  }

  let worst = 0;
  for (let i = -1000; i <= 3000; i++) {
    const x = i / 100 + 0.003;
    const r = realGamma(x);
    worst = Math.max(worst, Math.abs(gamma({ re: x, im: 0 }).re - r) / Math.abs(r));
  }
  t.ok(worst < 1e-12, `matches stdlib on [−10, 30] (worst ${worst.toExponential(2)})`);

  let rec = 0;
  for (let x = -9.75; x <= 20; x += 0.5) {
    for (let y = -30; y <= 30; y += 1.25) {
      const s = { re: x, im: y };
      const lhs = gamma({ re: x + 1, im: y });
      const rhs = cmul(s, gamma(s));
      rec = Math.max(rec, dist(lhs, rhs) / abs(lhs));
    }
  }
  t.ok(rec < 1e-12, `Γ(s + 1) = s Γ(s) (worst ${rec.toExponential(2)})`);
  t.end();
});

/** The ticket's grid, the axes, and points beside the poles and zeros. */
function grid(): C[] {
  const pts: C[] = [];
  for (let x = -10; x <= 10; x += 0.25) {
    for (let y = -50; y <= 50; y += 0.5) pts.push({ re: x, im: y });
  }
  for (const e of [1e-4, 1e-2]) {
    for (let k = 0; k <= 10; k++) {
      pts.push({ re: -k - e, im: 0 }, { re: -k + e, im: 0 }, { re: -k, im: e });
    }
    pts.push({ re: 1 + e, im: 0 }, { re: 1 - e, im: 0 }, { re: 1, im: e });
  }
  for (const y of ZEROS) pts.push({ re: 0.5, im: y }, { re: 0.5, im: -y });
  return pts;
}

interface Case {
  name: string;
  /** Points where the reference is out of the comparable range. */
  skip?: (ref: C) => boolean;
  scale: (ref: C) => number;
  tol64: number;
  tol32: number;
}

const CASES: Case[] = [
  {
    name: 'riemannZeta',
    scale: ref => Math.max(1, abs(ref)),
    // Measured 8.7e-12: real_exp's degree-9 polynomial (ticket 0290).
    tol64: 2e-11,
    // Measured 1.2e-6, at s = 0.01: the direct sum's N − 1 and −N cancel.
    tol32: 2e-6,
  },
  {
    name: 'gamma',
    skip: ref => !(abs(ref) > 1.2e-38 && abs(ref) < 3.4e38),
    scale: ref => abs(ref),
    // Measured 2.7e-12: real_exp's degree-9 polynomial (ticket 0290).
    tol64: 1e-11,
    // Measured 7.6e-7.
    tol32: 1.5e-6,
  },
];

for (const c of CASES) {
  test(`complex ${c.name}, WGSL: agrees with the JS (f64 and f32)`, t => {
    const ref = js<CFn>(c.name, 'complex');
    for (const [mode, round, tol] of [
      ['f64', (x: number) => x, c.tol64],
      ['f32', Math.fround, c.tol32],
    ] as const) {
      const got = wgsl(c.name, round);
      let worst = 0;
      let at: C = { re: 0, im: 0 };
      let compared = 0;
      for (const p of grid()) {
        const s = { re: Math.fround(p.re), im: Math.fround(p.im) };
        const r = ref(s);
        if (!Number.isFinite(r.re) || !Number.isFinite(r.im) || c.skip?.(r)) continue;
        const e = dist(got(s), r) / c.scale(r) / (1 + abs(s));
        compared++;
        if (!(e <= worst)) [worst, at] = [e, s];
      }
      t.ok(
        worst <= tol,
        `${mode}: error / (1 + |s|) ≤ ${tol.toExponential(1)} over ${compared} points (worst ${worst.toExponential(2)} at ${at.re} + ${at.im}i)`
      );
    }
    t.end();
  });
}

test('complex WGSL: the zeros and the pole', t => {
  const z = wgsl('riemannZeta', Math.fround);
  for (const y of ZEROS) {
    const m = abs(z({ re: 0.5, im: y }));
    t.ok(m < 1e-4, `f32 |ζ(½ + ${y.toFixed(4)}i)| = ${m.toExponential(2)} < 1e-4`);
  }
  t.equal(abs(z({ re: -4, im: 0 })), 0, 'f32 ζ(−4) = 0');
  const p = z({ re: 1, im: 0 });
  t.notOk(Number.isFinite(p.re) && Number.isFinite(p.im), 'f32 ζ(1) is not finite');
  const g = wgsl('gamma', Math.fround)({ re: -3, im: 0 });
  t.notOk(Number.isFinite(g.re) && Number.isFinite(g.im), 'f32 Γ(−3) is not finite');
  t.end();
});

/** ζ(s) for Re s > 0 by Euler–Maclaurin with 2|s| terms: where the library's has fewer, a check on them. */
function longZeta(s: C): C {
  const n = Math.ceil(2 * abs(s)) + 50;
  const power = (k: number): C => {
    const m = k ** -s.re;
    const a = -s.im * Math.log(k);
    return { re: m * Math.cos(a), im: m * Math.sin(a) };
  };
  const times = (a: C, b: C): C => ({
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  });
  const out: C = { re: 0, im: 0 };
  const add = (z: C, w = 1): void => {
    out.re += w * z.re;
    out.im += w * z.im;
  };
  for (let k = n - 1; k >= 1; k--) add(power(k));
  const p = power(n);
  add(p, 0.5);
  const d = (s.re - 1) ** 2 + s.im ** 2;
  add(times({ re: n * p.re, im: n * p.im }, { re: (s.re - 1) / d, im: -s.im / d }));
  let t = times(p, { re: s.re / n, im: s.im / n });
  // B_2j / (2j)!, enough at this n.
  for (const [j, b] of [1 / 12, -1 / 720, 1 / 30240, -1 / 1209600, 1 / 47900160].entries()) {
    add(t, b);
    for (const i of [2 * j + 1, 2 * j + 2]) t = times(t, { re: (s.re + i) / n, im: s.im / n });
  }
  return out;
}

test('complex ζ at great heights, and NaN beyond the limit (ticket 2590)', t => {
  const known = zeta({ re: 0.5, im: 1000 });
  // mpmath: zeta(0.5+1000j)
  const at1000 = { re: 0.356334367194396, im: 0.9319978312329937 };
  t.ok(dist(known, at1000) < 1e-10, 'ζ(½ + 1000i)');
  t.ok(dist(longZeta({ re: 0.5, im: 1000 }), at1000) < 1e-10, 'and the reference');
  const eta = js<CFn>('dirichletEta', 'complex');
  const shader = wgsl('riemannZeta', Math.fround);
  let worst = 0;
  let worstEta = 0;
  let worst32 = 0;
  for (const x of [0.5, 1.25, 3]) {
    for (let y = 50; y <= ZETA_MAX_HEIGHT; y += 23.75) {
      const s = { re: x, im: y };
      const r = longZeta(s);
      const p = 2 ** (1 - x);
      const f = { re: 1 - p * Math.cos(y * Math.LN2), im: p * Math.sin(y * Math.LN2) };
      const e = { re: f.re * r.re - f.im * r.im, im: f.re * r.im + f.im * r.re };
      worst = Math.max(worst, dist(zeta(s), r));
      worstEta = Math.max(worstEta, dist(eta(s), e));
      worst32 = Math.max(worst32, dist(shader(s), r) / abs(s));
    }
  }
  t.ok(worst < 1e-10, `ζ in JS: error ${worst.toExponential(1)} < 1e-10`);
  t.ok(worstEta < 1e-9, `η in JS: error ${worstEta.toExponential(1)} < 1e-9`);
  t.ok(worst32 < 2e-6, `ζ in WGSL, f32: error / |s| ${worst32.toExponential(1)} < 2e-6`);
  for (const f of [zeta, eta, shader, wgsl('dirichletEta', Math.fround)]) {
    for (const y of [ZETA_MAX_HEIGHT + 1, -ZETA_MAX_HEIGHT - 1, 1e6]) {
      for (const x of [-3, 0.5, 2]) {
        const v = f({ re: x, im: y });
        t.ok(Number.isNaN(v.re) && Number.isNaN(v.im), `NaN at ${x} + ${y}i`);
      }
    }
  }
  const far = zeta({ re: 5000, im: 0 });
  t.deepEqual([far.re, Math.abs(far.im)], [1, 0], 'a large real part has no limit');
  t.end();
});

test('complex signatures: registered beside the real ones (D12)', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createExtendedLibrary());
  for (const name of ['gamma', 'riemannZeta']) {
    t.equal(reg.findSignature(name, ['real'])?.returnType, 'real', `${name}(real) is real`);
    const cx = reg.findSignature(name, ['complex']);
    t.equal(cx?.returnType, 'complex', `${name}(complex) is complex`);
    t.ok(cx?.targets.wgsl, `${name}(complex) has a wgsl target`);
  }
  t.ok(signature('riemannZeta', 'real').targets.wgsl, 'real ζ draws on the GPU');

  const complexWithWgsl = ops
    // Signatures whose arguments are all complex: `beta(complex, complex)`
    // counts; (complex, real) ones (Jacobi sn, cn, dn) are checked in jacobi.test.ts,
    // (real, complex) ones (the Bessel family) in numerics/bessel.test.ts.
    .filter(o =>
      o.signatures.some(
        s => s.argTypes.length > 0 && s.argTypes.every(a => a === 'complex') && s.targets.wgsl
      )
    )
    .map(o => o.name)
    // The Airy functions are checked in airy.test.ts (ticket 1103).
    .filter(n => !AIRY_NAMES.includes(n))
    .sort();
  // Lambert W's are checked in lambertw-wgsl.test.ts (ticket 1104).
  t.deepEqual(
    complexWithWgsl,
    // Ticket 1099's are checked in gamma-family.test.ts.
    [
      ...CASES.map(c => c.name),
      ...ERF_CHECKED,
      'beta',
      'digamma',
      'dirichletEta',
      'trigamma',
      'lambertW',
      'lambertWm1',
    ].sort(),
    'every complex wgsl emit is checked here, in complex-erf.test.ts gamma-family.test.ts or lambertw-wgsl.test.ts'
  );
  t.end();
});

test('2594: finite near a pole and far out, where |z|² leaves the range', t => {
  const close = (got: C, want: C, tol: number, what: string) => {
    const off = dist(got, want) / abs(want);
    t.ok(off < tol, `${what}: ${off.toExponential(1)}`);
  };
  const cases: [string, number[]][] = [
    ['digamma', [1e-30, 1e-21, 1e20, 1e30]],
    ['trigamma', [1e-18, 1e-12, 1e20, 1e30]],
    ['erf', [1e20, 1e30]],
    ['dawson', [1e20, 1e30]],
    ['faddeeva', [1e20, 1e30]],
    ['riemannZeta', [1e-30, 1e-21]],
  ];
  for (const [name, sizes] of cases) {
    const f64 = js<CFn>(name, 'complex');
    const f32 = wgsl(name, Math.fround);
    for (const s of sizes) {
      for (const [a, b] of [
        [1, 0.5],
        [-1, 0.7],
      ]) {
        const z = { re: Math.fround(a * s), im: Math.fround(b * s) };
        close(f32(z), f64(z), 1e-5, `${name} at ${a * s} + ${b * s}i, f32`);
      }
    }
  }
  // The f64 versions against the leading term.
  const inv = (s: number): C => ({ re: 0.5 / s, im: -0.5 / s }); // 1 / (s + i s)
  for (const s of [1e-170, 1e-200]) {
    const g = js<CFn>('digamma', 'complex')({ re: s, im: s });
    close(g, { re: -inv(s).re, im: -inv(s).im }, 1e-14, `digamma at ${s}`);
  }
  for (const s of [1e160, 1e200]) {
    const w = js<CFn>('faddeeva', 'complex')({ re: s, im: s });
    const k = 1 / Math.sqrt(Math.PI); // w(z) → i / (√π z)
    close(w, { re: (0.5 * k) / s, im: (0.5 * k) / s }, 1e-14, `faddeeva at ${s}`);
    close(js<CFn>('erf', 'complex')({ re: s, im: s / 2 }), { re: 1, im: 0 }, 1e-15, `erf at ${s}`);
  }
  t.end();
});
