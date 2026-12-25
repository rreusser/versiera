/**
 * The Jacobi kernels (ticket 1102), `src/numerics/jacobi.ts`, on their
 * own: against mpmath's `ellipfun` (`jacobi-reference.json`, written by
 * `scripts/jacobi-reference.py`), the identities, the periods, the limits
 * m = 0 and m = 1, and the fixed step count the WGSL uses. Imports only
 * the kernel file and its table; `../jacobi.test.ts` tests the WGSL and
 * the registration.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import {
  complexCn,
  complexDn,
  complexSn,
  ellipticK,
  jacobiAm,
  jacobiReal,
  jacobiSnCn,
  type Pair,
} from '../../src/numerics/jacobi.js';

interface Row {
  m: number;
  z: Pair;
  sn: Pair;
  cn: Pair;
  dn: Pair;
}
interface RealRow {
  m: number;
  u: number;
  sncndn: [number, number, number];
}
const TABLE: { rows: Row[]; real: RealRow[]; am: [number, number, number][] } = JSON.parse(
  readFileSync(new URL('./jacobi-reference.json', import.meta.url), 'utf8')
);

const NAMES = ['sn', 'cn', 'dn'] as const;
const FNS = { sn: complexSn, cn: complexCn, dn: complexDn };
const abs = (z: Pair): number => Math.hypot(z[0], z[1]);
const dist = (a: Pair, b: Pair): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mul = (a: Pair, b: Pair): Pair => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];

test('Jacobi kernels: complex sn, cn, dn agree with mpmath', t => {
  let worst = 0;
  let at = '';
  for (const row of TABLE.rows) {
    for (const name of NAMES) {
      const e = dist(FNS[name](row.z, row.m), row[name]) / Math.max(1, abs(row[name]));
      if (!(e <= worst)) [worst, at] = [e, `${name}(${row.z[0]} + ${row.z[1]}i | ${row.m})`];
    }
  }
  // Measured 2.3e-13, at m = 0.9 and |z| = 42 (the reduction by 2K).
  t.ok(
    worst < 1e-12,
    `${TABLE.rows.length * 3} values, m from 0 to 1: error / max(1, |f|) < 1e-12 (worst ${worst.toExponential(2)}, ${at})`
  );
  t.end();
});

test('Jacobi kernels: complex sn, cn, dn at m outside [0, 1] (ticket 1140)', t => {
  // Integrated from the definition: `scripts/jacobi-outside-reference.py`.
  const { rows }: { rows: Row[] } = JSON.parse(
    readFileSync(new URL('./jacobi-outside-reference.json', import.meta.url), 'utf8')
  );
  const worst = new Map<number, [number, string]>();
  for (const row of rows) {
    for (const name of NAMES) {
      const e = dist(FNS[name](row.z, row.m), row[name]) / Math.max(1, abs(row[name]));
      if (!(e <= (worst.get(row.m)?.[0] ?? -1))) worst.set(row.m, [e, `${name}(${row.z})`]);
    }
  }
  t.ok(rows.length > 250, `${rows.length * 3} values`);
  for (const [m, [e, at]] of worst) {
    t.ok(e < 1e-12, `m = ${m}: error / max(1, |f|) < 1e-12 (worst ${e.toExponential(2)}, ${at})`);
  }
  let axis = 0;
  let seam = 0;
  for (const m of [-20, -3, -0.5, 1.5, 4, 30]) {
    for (let x = -10; x <= 10; x += 0.137) {
      const want = jacobiReal(x, m);
      NAMES.forEach((name, i) => {
        axis = Math.max(axis, dist(FNS[name]([x, 0], m), [want[i], 0]));
      });
    }
  }
  t.ok(axis < 1e-13, `on the real axis, the real functions (worst ${axis.toExponential(2)})`);
  for (const at of [0, 1]) {
    for (const z of [
      [0.7, 0.4],
      [-1.3, 0.9],
      [2.1, -0.6],
    ] as Pair[]) {
      for (const name of NAMES) {
        const [a, b] = [at - 1e-13, at + 1e-13].map(m => FNS[name](z, m));
        seam = Math.max(seam, dist(a, b));
      }
    }
  }
  t.ok(seam < 1e-11, `no step at m = 0 and m = 1 (worst ${seam.toExponential(2)})`);
  t.end();
});

test('Jacobi kernels: real sn, cn, dn agree with mpmath, every real m', t => {
  let worst = 0;
  let at = '';
  for (const row of TABLE.real) {
    const got = jacobiReal(row.u, row.m);
    for (let i = 0; i < 3; i++) {
      const want = row.sncndn[i];
      const e = Math.abs(got[i] - want) / Math.max(1, Math.abs(want));
      if (!(e <= worst)) [worst, at] = [e, `${NAMES[i]}(${row.u} | ${row.m})`];
    }
  }
  // Measured 4.3e-14 (the reduction of |u| = 37 by 2K).
  t.ok(
    worst < 1e-12,
    `${TABLE.real.length * 3} values, m from −20 to 30: error / max(1, |f|) < 1e-12 (worst ${worst.toExponential(2)}, ${at})`
  );
  t.end();
});

test('Jacobi kernels: am inverts mpmath’s ellipf, every real m (ticket 1143)', t => {
  let worst = 0;
  let at = '';
  for (const [m, u, phi] of TABLE.am) {
    const e = Math.abs(jacobiAm(u, m) - phi) / Math.max(1, Math.abs(phi));
    if (!(e <= worst)) [worst, at] = [e, `am(${u} | ${m}) = ${phi}`];
  }
  t.ok(
    worst < 1e-12,
    `${TABLE.am.length} values, m from −20 to 30: am(F(φ | m) | m) = φ (worst ${worst.toExponential(2)}, ${at})`
  );
  // sin am = sn and cos am = cn, and am is odd and continuous, next to
  // m = 1, where stdlib's series took u mod 2K with the sign of u.
  for (const m of [0.5, 1 - 1e-8, 1 - 1e-12, 1, -3, 4]) {
    let identity = 0;
    let odd = 0;
    let jump = 0;
    let prev = jacobiAm(-60, m);
    for (let u = -60; u <= 60; u += 0.0137) {
      const a = jacobiAm(u, m);
      const [sn, cn] = jacobiReal(u, m);
      identity = Math.max(identity, Math.abs(Math.sin(a) - sn), Math.abs(Math.cos(a) - cn));
      odd = Math.max(odd, Math.abs(a + jacobiAm(-u, m)));
      jump = Math.max(jump, Math.abs(a - prev));
      prev = a;
    }
    t.ok(
      identity < 1e-13,
      `m = ${m}: sin am = sn, cos am = cn on [−60, 60] (${identity.toExponential(2)})`
    );
    t.ok(odd < 1e-12, `m = ${m}: am(−u) = −am(u) (${odd.toExponential(2)})`);
    // The step is 0.0137 and |am′| = |dn| ≤ max(1, √(1 − m)) = 2 at m = −3.
    t.ok(
      jump <= 0.0137 * 2 + 1e-12,
      `m = ${m}: am has no jump (largest step ${jump.toExponential(2)})`
    );
  }
  const m = 1 - 1e-8;
  const K = ellipticK(m);
  t.ok(
    Math.abs(Math.sin(jacobiAm(-2.2 * K, m)) - 0.9715563606469458) < 1e-12,
    'sin am(−2.2K | 1 − 1e-8) = 0.9716'
  );
  t.ok(Math.abs(jacobiAm(-3 * K, m) + 1.5 * Math.PI) < 1e-12, 'am(−3K | 1 − 1e-8) = −3π/2');
  t.end();
});

test('Jacobi kernels: identities, periods, limits, K', t => {
  let ident = 0;
  let period = 0;
  for (const m of [0.05, 0.3, 0.5, 0.8, 0.99, 0.999999]) {
    const K = ellipticK(m);
    const Kp = ellipticK(1 - m);
    for (let x = -3; x <= 3; x += 0.37) {
      for (let y = -2; y <= 2; y += 0.29) {
        const z: Pair = [x, y];
        const s = complexSn(z, m);
        const c = complexCn(z, m);
        const d = complexDn(z, m);
        const s2 = mul(s, s);
        const c2 = mul(c, c);
        const d2 = mul(d, d);
        const scale = Math.max(1, abs(s2));
        ident = Math.max(
          ident,
          dist([s2[0] + c2[0], s2[1] + c2[1]], [1, 0]) / scale,
          dist([m * s2[0] + d2[0], m * s2[1] + d2[1]], [1, 0]) / scale
        );
        const sc = Math.max(1, abs(s), abs(c), abs(d));
        period = Math.max(
          period,
          dist(complexSn([x + 4 * K, y], m), s) / sc,
          dist(complexSn([x, y + 2 * Kp], m), s) / sc,
          dist(complexCn([x + 2 * K, y + 2 * Kp], m), c) / sc,
          dist(complexDn([x + 2 * K, y], m), d) / sc,
          dist(complexDn([x, y + 4 * Kp], m), d) / sc
        );
      }
    }
  }
  t.ok(ident < 1e-12, `sn² + cn² = 1, dn² + m sn² = 1 (worst ${ident.toExponential(2)})`);
  t.ok(
    period < 1e-11,
    `periods 4K, 2iK′ (sn), 2K + 2iK′ (cn), 2K, 4iK′ (dn) (worst ${period.toExponential(2)})`
  );

  let lim = 0;
  for (let x = -4; x <= 4; x += 0.5) {
    for (let y = -1.4; y <= 1.4; y += 0.35) {
      const z: Pair = [x, y];
      const sin: Pair = [Math.sin(x) * Math.cosh(y), Math.cos(x) * Math.sinh(y)];
      const cos: Pair = [Math.cos(x) * Math.cosh(y), -Math.sin(x) * Math.sinh(y)];
      const den = Math.cosh(2 * x) + Math.cos(2 * y);
      const tanh: Pair = [Math.sinh(2 * x) / den, Math.sin(2 * y) / den];
      const sech: Pair = [
        (2 * Math.cosh(x) * Math.cos(y)) / den,
        (-2 * Math.sinh(x) * Math.sin(y)) / den,
      ];
      for (const [got, want] of [
        [complexSn(z, 0), sin],
        [complexCn(z, 0), cos],
        [complexDn(z, 0), [1, 0]],
        [complexSn(z, 1), tanh],
        [complexCn(z, 1), sech],
        [complexDn(z, 1), sech],
      ] as [Pair, Pair][]) {
        lim = Math.max(lim, dist(got, want) / Math.max(1, abs(want)));
      }
    }
  }
  t.ok(
    lim < 1e-13,
    `m = 0 is sin, cos, 1; m = 1 is tanh, sech, sech (worst ${lim.toExponential(2)})`
  );

  t.ok(Math.abs(ellipticK(0.5) - 1.8540746773013719) < 1e-15, 'K(½) = 1.8540746773013719');
  t.ok(Math.abs(ellipticK(0) - Math.PI / 2) < 1e-16, 'K(0) = π/2');
  t.equal(ellipticK(1), Infinity, 'K(1) = ∞');
  const pole = complexSn([0, ellipticK(0.5)], 0.5);
  t.ok(abs(pole) > 1e14 || !Number.isFinite(abs(pole)), 'sn(iK′ | ½) is a pole');
  t.ok(Number.isNaN(complexSn([1, 1], NaN)[0]), 'a NaN parameter is NaN');
  t.end();
});

test('Jacobi kernels: ten fixed Landen levels (the WGSL) = converged', t => {
  let fixed = 0;
  for (const m of [0, 1e-30, 1e-6, 0.3, 0.9, 0.999999, 1 - 1e-12, 1 - 1e-15]) {
    for (let u = -30; u < 30; u += 0.137) {
      const a = jacobiSnCn(u, m, 1 - m);
      const b = jacobiSnCn(u, m, 1 - m, 10, -1);
      fixed = Math.max(fixed, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    }
  }
  t.ok(fixed < 1e-14, `worst ${fixed.toExponential(2)}`);
  t.end();
});
