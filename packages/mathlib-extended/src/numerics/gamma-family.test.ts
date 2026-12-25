/**
 * The JS (f64) kernels of `gamma-family.ts` against mpmath (ticket
 * 1099). The table is `gamma-family.reference.json`, written once by
 * `scripts/gamma-family-reference.py` at 40 digits. Prints the worst
 * error per function and region.
 *
 * ψ and η have zeros, so their error is relative to max(|f|, 1); ψ₁ and
 * B have none in the table's range of interest, so theirs is relative
 * to |f|.
 */

import test from 'tape';
import {
  complexBeta,
  complexDigamma,
  complexDirichletEta,
  complexTrigamma,
  type Complex,
} from './gamma-family.js';
import reference from './gamma-family.reference.json' with { type: 'json' };

type Row = number[];
type Fn = (z: Complex) => Complex;

const dist = (a: Complex, re: number, im: number): number => Math.hypot(a.re - re, a.im - im);

interface Region {
  name: string;
  has: (x: number, y: number) => boolean;
}

/** Near a pole: within 0.15 of a non-positive integer. */
const nearPole = (x: number, y: number): boolean =>
  x < 0.5 && Math.hypot(x - Math.round(x), y) < 0.15;

const PSI_REGIONS: Region[] = [
  { name: 'Re z ≥ ½', has: x => x >= 0.5 },
  { name: 'Re z < ½, away from poles', has: (x, y) => x < 0.5 && !nearPole(x, y) },
  { name: 'within 0.15 of a pole', has: nearPole },
];

function worst(
  rows: Row[],
  f: Fn,
  scale: (m: number) => number,
  regions: Region[]
): { name: string; worst: number; at: number[]; count: number }[] {
  return regions.map(r => {
    let w = 0;
    let at: number[] = [];
    let count = 0;
    for (const [x, y, re, im] of rows) {
      if (!r.has(x, y)) continue;
      count++;
      const e = dist(f({ re: x, im: y }), re, im) / scale(Math.hypot(re, im));
      if (!(e <= w)) [w, at] = [e, [x, y]];
    }
    return { name: r.name, worst: w, at, count };
  });
}

const CASES: {
  name: string;
  f: Fn;
  scale: (m: number) => number;
  regions: Region[];
  tol: number;
}[] = [
  // Measured 5.0e-16.
  {
    name: 'digamma',
    f: complexDigamma,
    scale: m => Math.max(1, m),
    regions: PSI_REGIONS,
    tol: 2e-15,
  },
  // Measured 5.0e-16.
  { name: 'trigamma', f: complexTrigamma, scale: m => m, regions: PSI_REGIONS, tol: 2e-15 },
  {
    name: 'dirichletEta',
    f: complexDirichletEta,
    scale: m => Math.max(1, m),
    regions: [
      { name: 'Re s ≥ 0', has: x => x >= 0 },
      { name: 'Re s < 0', has: x => x < 0 },
    ],
    // Measured 2.0e-12: ζ's Euler–Maclaurin sum (ticket 0297).
    tol: 1e-11,
  },
];

for (const c of CASES) {
  test(`complex ${c.name}, JS: against mpmath`, t => {
    const rows = (reference as unknown as Record<string, Row[]>)[c.name];
    for (const r of worst(rows, c.f, c.scale, c.regions)) {
      t.ok(
        r.worst <= c.tol,
        `${r.name}: ${r.worst.toExponential(2)} ≤ ${c.tol.toExponential(0)} over ${r.count} points (worst at ${r.at})`
      );
    }
    t.end();
  });
}

test('complex beta, JS: against mpmath', t => {
  let w = 0;
  let at: number[] = [];
  for (const [ar, ai, br, bi, re, im] of reference.beta) {
    const e =
      dist(complexBeta({ re: ar, im: ai }, { re: br, im: bi }), re, im) / Math.hypot(re, im);
    if (!(e <= w)) [w, at] = [e, [ar, ai, br, bi]];
  }
  // Measured 2.5e-13: ln Γ's cancellation, |ln Γ| × ε.
  t.ok(w <= 1e-12, `relative error ${w.toExponential(2)} ≤ 1e-12 (worst at ${at})`);
  t.end();
});

test('gamma family, JS: special values and poles', t => {
  const finite = (z: Complex): boolean => Number.isFinite(z.re) && Number.isFinite(z.im);
  const near = (z: Complex, re: number, im: number, tol = 1e-15): boolean =>
    dist(z, re, im) <= tol * Math.max(1, Math.hypot(re, im));
  const euler = 0.5772156649015329;
  t.ok(near(complexDigamma({ re: 1, im: 0 }), -euler, 0), 'ψ(1) = −γ');
  t.ok(near(complexTrigamma({ re: 1, im: 0 }), Math.PI ** 2 / 6, 0), 'ψ₁(1) = π²/6');
  t.ok(near(complexDirichletEta({ re: 1, im: 0 }), Math.LN2, 0), 'η(1) = ln 2');
  t.ok(near(complexDirichletEta({ re: 1 + 1e-9, im: 0 }), Math.LN2, 0, 1e-9), 'η(1 + 1e-9) ≈ ln 2');
  t.ok(near(complexDirichletEta({ re: 0, im: 0 }), 0.5, 0), 'η(0) = ½');
  t.ok(near(complexBeta({ re: 2, im: 0 }, { re: 3, im: 0 }), 1 / 12, 0, 1e-14), 'B(2, 3) = 1/12');
  // ψ(1 + iy) − ψ(1 − iy) = 2i Im ψ(1 + iy), and Im ψ(iy) = π coth(πy)/2 + 1/(2y).
  for (const y of [0.3, 2, 40]) {
    const want = Math.PI / Math.tanh(Math.PI * y) / 2 + 1 / (2 * y);
    t.ok(Math.abs(complexDigamma({ re: 0, im: y }).im - want) < 1e-14 * want, `Im ψ(${y}i)`);
  }
  for (let k = 0; k <= 5; k++) {
    t.notOk(finite(complexDigamma({ re: -k, im: 0 })), `ψ(${-k}) is not finite (pole)`);
    t.notOk(finite(complexTrigamma({ re: -k, im: 0 })), `ψ₁(${-k}) is not finite (pole)`);
    t.notOk(
      finite(complexBeta({ re: -k, im: 0 }, { re: 0.5, im: 0 })),
      `B(${-k}, ½) is not finite`
    );
  }
  // Far out: no overflow in cot or csc² for large |Im z|.
  for (const z of [
    { re: -3.5, im: 400 },
    { re: -200.25, im: -150 },
  ]) {
    t.ok(
      finite(complexDigamma(z)) && finite(complexTrigamma(z)),
      `ψ, ψ₁ finite at ${z.re} + ${z.im}i`
    );
  }
  t.end();
});
