/**
 * Jacobi sn, cn, dn (ticket 1102) as the library registers them,
 * `src/jacobi.ts`. The kernels themselves are tested against mpmath in
 * `numerics/jacobi.test.ts`.
 *
 * JS: the real signatures (ticket 1102's kernel since ticket 1141, in
 * place of stdlib's `ellipj`) against mpmath, and the complex signature on
 * the real axis.
 *
 * WGSL: the emitted text through `wgsl-eval.ts`, in f64 (the same
 * algorithm with ten fixed Landen levels: must match the JS to rounding) and
 * in f32 (what the shader computes, with correctly rounded built-ins),
 * against the JS at the f32 input. The f32 error grows with the
 * argument: the reduction u − 2Kk carries the rounding of 2K times k.
 * The measure is error / max(1, |f|) / (1 + |z|/K), with |z|/K the number
 * of quarter periods the argument spans.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { OperationRegistry, createBuiltinRealLibrary } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';

interface C {
  re: number;
  im: number;
}
type Name = 'sn' | 'cn' | 'dn';
const NAMES: Name[] = ['sn', 'cn', 'dn'];

const ops = createExtendedOperations();

function signature(name: Name, argTypes: string[]) {
  const sig = ops
    .find(o => o.name === name)
    ?.signatures.find(s => s.argTypes.join() === argTypes.join());
  if (!sig) throw new Error(`the extended library registers no ${name}(${argTypes.join(', ')})`);
  return sig;
}

function js<F>(name: Name, argTypes: string[]): F {
  const impl = signature(name, argTypes).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return impl.evaluate as unknown as F;
}

type CFn = (z: C, m: number) => C;
type RFn = (u: number, m: number) => number;
const cx = (name: Name): CFn => js<CFn>(name, ['complex', 'real']);
const real = (name: Name): RFn => js<RFn>(name, ['real', 'real']);

/** `name`'s WGSL emit for `argTypes`, wrapped as `__f`. */
function wgslSource(name: Name, argTypes: string[]): string {
  const impl = signature(name, argTypes).targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const out = impl.codegen('a0', 'a1');
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const complex = argTypes[0] === 'complex';
  const ret = complex ? 'vec2<f32>' : 'f32';
  const a0 = complex ? 'vec2<f32>' : 'f32';
  return `${helpers.join('\n\n')}\nfn __f(a0: ${a0}, a1: f32) -> ${ret} { return ${code}; }\n`;
}

function wgslComplex(name: Name, round: (x: number) => number): CFn {
  const mod = parseWgsl(wgslSource(name, ['complex', 'real']), round);
  return (z, m) => {
    const [re, im] = mod.call2('__f', [z.re, z.im], m);
    return { re, im };
  };
}

function wgslReal(name: Name, round: (x: number) => number): RFn {
  const mod = parseWgsl(wgslSource(name, ['real', 'real']), round);
  return (u, m) => mod.call('__f', u, m);
}

const abs = (z: C): number => Math.hypot(z.re, z.im);
const dist = (a: C, b: C): number => Math.hypot(a.re - b.re, a.im - b.im);
const ellipk = js<(m: number) => number>('ellipk' as Name, ['real']);

const TABLE: { real: { m: number; u: number; sncndn: [number, number, number] }[] } = JSON.parse(
  readFileSync(new URL('./numerics/jacobi-reference.json', import.meta.url), 'utf8')
);

test('Jacobi, JS: the real signatures agree with mpmath, every real m (ticket 1141)', t => {
  const fns = NAMES.map(real);
  let worst = 0;
  let at = '';
  for (const row of TABLE.real) {
    for (let i = 0; i < 3; i++) {
      const want = row.sncndn[i];
      const e = Math.abs(fns[i](row.u, row.m) - want) / Math.max(1, Math.abs(want));
      if (!(e <= worst)) [worst, at] = [e, `${NAMES[i]}(${row.u} | ${row.m})`];
    }
  }
  t.ok(
    worst < 1e-12,
    `${TABLE.real.length * 3} values, m from −20 to 30 (worst ${worst.toExponential(2)}, ${at})`
  );
  // The reproduction: stdlib's ellipj gave −2.0000000947 and −16.65.
  const m = 1 - 1e-8;
  const K = ellipk(m);
  t.ok(Math.abs(fns[1](-2 * K, m) + 1) < 1e-12, 'cn(−2K | 1 − 1e-8) = −1');
  t.ok(
    Math.abs(fns[1](-2.2 * K, m) + 0.23680844175507104) < 1e-9,
    'cn(−2.2K | 1 − 1e-8) = −0.2368'
  );
  let bound = 0;
  for (let u = -60; u <= 60; u += 0.0731) bound = Math.max(bound, Math.abs(fns[1](u, m)));
  t.ok(bound <= 1, `|cn(u | 1 − 1e-8)| ≤ 1 on [−60, 60] (max ${bound})`);

  let worstAxis = 0;
  for (const m of [0, 1e-9, 0.2, 0.5, 0.9, 0.9999, 1 - 1e-8, 1]) {
    for (let u = -20; u <= 20; u += 0.173) {
      for (let i = 0; i < 3; i++) {
        const want = fns[i](u, m);
        const c = cx(NAMES[i])({ re: u, im: 0 }, m);
        worstAxis = Math.max(worstAxis, Math.abs(c.re - want) + Math.abs(c.im));
      }
    }
  }
  t.ok(worstAxis < 1e-14, `complex on the real axis = real (worst ${worstAxis.toExponential(2)})`);
  t.end();
});

test('Jacobi, JS: am is the kernel’s, every real m (ticket 1143)', t => {
  const am = js<RFn>('am' as Name, ['real', 'real']);
  const sn = real('sn');
  // The reproduction: stdlib's ellipj gave sin am(−2.2K | 1 − 1e-8) = −0.5873.
  const m = 1 - 1e-8;
  const K = ellipk(m);
  t.ok(
    Math.abs(Math.sin(am(-2.2 * K, m)) - 0.9715563606469458) < 1e-12,
    'sin am(−2.2K | 1 − 1e-8) = 0.9716'
  );
  t.ok(
    Math.abs(Math.sin(am(2.2 * K, m)) + 0.9715563606469458) < 1e-12,
    'sin am(2.2K | 1 − 1e-8) = −0.9716'
  );
  let worst = 0;
  for (let u = -60; u <= 60; u += 0.0731)
    worst = Math.max(worst, Math.abs(Math.sin(am(u, m)) - sn(u, m)));
  t.ok(
    worst < 1e-13,
    `sin am(u | 1 − 1e-8) = sn(u | 1 − 1e-8) on [−60, 60] (worst ${worst.toExponential(2)})`
  );
  t.notOk(signature('am' as Name, ['real', 'real']).realDomain, 'am is computed for every real m');
  t.end();
});

/**
 * K and K′, the quarter periods along the axes, of the parameter in
 * [0, 1] that m is carried to (A&S 16.10, 16.11), in z's scale.
 */
function quarters(m: number): [number, number] {
  const k = m < 0 ? Math.sqrt(1 - m) : m > 1 ? Math.sqrt(m) : 1;
  const mu = m < 0 ? -m / (1 - m) : m > 1 ? 1 / m : m;
  return [ellipk(mu) / k, ellipk(1 - mu) / k];
}

/** Points for the WGSL runs: three periods each way, and far out. */
function grid(m: number): C[] {
  const [K, Kp] = quarters(m);
  const sx = Math.min(3 * K, 12);
  const sy = Math.min(3 * Kp, 12);
  const pts: C[] = [];
  for (let i = -12; i <= 12; i++) {
    for (let j = -12; j <= 12; j++)
      pts.push({ re: (i / 12) * sx + 0.013, im: (j / 12) * sy + 0.007 });
  }
  for (const r of [30, 60]) pts.push({ re: r, im: 0.3 }, { re: -0.4, im: r }, { re: r, im: -r });
  return pts;
}

const MS = [0, 1e-6, 0.1, 0.5, 0.9, 0.999, 0.9999999, 1, -20, -3, -0.5, -0.001, 1.001, 1.5, 4, 30];

test('Jacobi, WGSL: complex sn, cn, dn agree with the JS (f64 and f32)', t => {
  for (const name of NAMES) {
    const ref = cx(name);
    for (const [mode, round, tol] of [
      ['f64', (x: number) => x, 1e-13],
      // Measured 9.6e-6, beside the pole iK′ = 1.854i at m = ½ (z =
      // 0.013 + 1.861i), where the relative error grows with |f|.
      ['f32', Math.fround, 2e-5],
    ] as const) {
      const got = wgslComplex(name, round);
      let worst = 0;
      let at = '';
      let compared = 0;
      for (const m0 of MS) {
        const m = Math.fround(m0);
        const quarter = Math.min(...quarters(m));
        for (const p of grid(m0)) {
          const z = { re: Math.fround(p.re), im: Math.fround(p.im) };
          const r = ref(z, m);
          if (!(abs(r) < 1e6)) continue; // next to a pole
          const e = dist(got(z, m), r) / Math.max(1, abs(r)) / (1 + abs(z) / quarter);
          compared++;
          if (!(e <= worst)) [worst, at] = [e, `${z.re} + ${z.im}i | ${m}`];
        }
      }
      t.ok(
        worst <= tol,
        `${name} ${mode}: error / max(1, |f|) / (1 + |z|/K) ≤ ${tol.toExponential(1)} over ${compared} points (worst ${worst.toExponential(2)} at ${at})`
      );
    }
  }
  t.end();
});

test('Jacobi, WGSL: real sn, cn, dn agree with the JS, every real m (f32)', t => {
  for (const name of NAMES) {
    const ref = real(name);
    const got = wgslReal(name, Math.fround);
    let worst = 0;
    let at = '';
    for (const m0 of [-4, -1, -0.01, 0, 1e-6, 0.3, 0.7, 0.99, 0.99999, 1, 1.01, 2, 6]) {
      const m = Math.fround(m0);
      for (let u0 = -25; u0 <= 25; u0 += 0.0973) {
        const u = Math.fround(u0);
        const want = ref(u, m);
        const e = Math.abs(got(u, m) - want) / (1 + Math.abs(u));
        if (!(e <= worst)) [worst, at] = [e, `${u} | ${m}`];
      }
    }
    // Measured 4.5e-7 (cn at u = 23, m = −4).
    t.ok(
      worst < 1e-6,
      `${name} f32: error / (1 + |u|) < 1e-6 (worst ${worst.toExponential(2)} at ${at})`
    );
  }
  t.end();
});

/**
 * The device check's grids and measures (`packages/docs/src/gpu-check.ts`,
 * ticket 0290), so its model tolerances hold for the f32 model:
 * (real, real) on [−50, 50]², (complex, real) at 20 000 pseudo-random
 * z in [−10, 10]², m in [0, 1], skipping |f| ≥ 1e3 (beside a pole).
 */
test('Jacobi, WGSL: the device check’s model tolerances (f32)', t => {
  for (const name of NAMES) {
    const r = real(name);
    const gr = wgslReal(name, Math.fround);
    let worst = 0;
    for (let i = 0; i < 150; i++) {
      for (let j = 0; j < 150; j++) {
        const u = Math.fround(-50 + (100 * i) / 149);
        const m = Math.fround(-50 + (100 * j) / 149);
        const want = r(u, m);
        const e =
          Math.abs(gr(u, m) - want) /
          Math.max(Math.abs(want), 1) /
          (1 + Math.abs(u) * Math.sqrt(1 + Math.abs(m)));
        if (!(e <= worst)) worst = e;
      }
    }
    // Measured 3.1e-7 (cn).
    t.ok(worst < 6e-7, `${name}(real, real): ${worst.toExponential(2)} < 6e-7`);

    const c = cx(name);
    const gc = wgslComplex(name, Math.fround);
    let seed = 12345;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    worst = 0;
    for (let i = 0; i < 20000; i++) {
      const z = { re: Math.fround(next() * 20 - 10), im: Math.fround(next() * 20 - 10) };
      const m = Math.fround(next());
      const want = c(z, m);
      if (!(abs(want) < 1e3)) continue;
      const e = dist(gc(z, m), want) / Math.max(abs(want), 1) / (1 + abs(z));
      if (!(e <= worst)) worst = e;
    }
    // Measured 3.0e-6.
    t.ok(worst < 6e-6, `${name}(complex, real): ${worst.toExponential(2)} < 6e-6`);
  }
  t.end();
});

test('Jacobi: signatures and dispatch (D12)', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createExtendedLibrary());
  for (const name of NAMES) {
    const r = reg.findSignatureMatch(name, ['real', 'real']);
    t.deepEqual(
      r?.signature.argTypes,
      ['real', 'real'],
      `${name}(real, real) takes the real kernel`
    );
    t.ok(r?.signature.targets.wgsl, `${name}(real, real) has a wgsl target`);
    const c = reg.findSignatureMatch(name, ['complex', 'real']);
    t.deepEqual(c?.signature.argTypes, ['complex', 'real'], `${name}(complex, real) is complex`);
    t.equal(c?.cost, 0, `${name}(complex, real) is an exact match`);
    t.ok(c?.signature.targets.wgsl, `${name}(complex, real) has a wgsl target`);
    t.equal(
      reg.findSignature(name, ['complex', 'complex']),
      null,
      `${name}(complex, complex) is not registered`
    );
  }
  t.end();
});
