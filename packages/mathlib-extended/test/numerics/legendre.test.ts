/**
 * The Legendre polynomials (ticket 1111), `src/numerics/legendre.ts`,
 * against mpmath (`legendre-reference.json`, made by
 * `legendre-reference.py` beside this file), in JS and through the WGSL
 * evaluator. The error is |P − P_ref| / max(1, |P_ref|): absolute on
 * [−1, 1], where |P_l| ≤ 1 and P_l has its zeros, relative outside.
 */

import test from 'tape';
import { LEGENDRE_WGSL, legendrep } from '../../src/numerics/legendre.js';
import { parseWgsl } from '../wgsl-eval.js';
import table from './legendre-reference.json' with { type: 'json' };

const ROWS = table as Array<[number, number, number]>;
const err = (v: number, ref: number) => Math.abs(v - ref) / Math.max(1, Math.abs(ref));

test('Legendre P_l: JS against mpmath', t => {
  let worst = 0;
  for (const [l, x, p] of ROWS) worst = Math.max(worst, err(legendrep(l, x), p));
  // Measured 1.6e-14 (l = 60 outside [−1, 1]: l roundings).
  t.ok(worst <= 3e-14, `max error ${worst.toExponential(2)} over ${ROWS.length} values`);
  t.ok(Number.isNaN(legendrep(-1, 0.5)), 'a negative degree is NaN');
  t.ok(Number.isNaN(legendrep(2.5, 0.5)), 'a non-integer degree is NaN');
  t.equal(legendrep(7, 1), 1, 'P_l(1) = 1');
  t.equal(legendrep(7, -1), -1, 'P_l(−1) = (−1)ˡ');
  t.end();
});

test('Legendre P_l: WGSL (f64 and f32) against mpmath', t => {
  const src = `${LEGENDRE_WGSL.wgsl}\nfn __f(a0: f32, a1: f32) -> f32 { return ext_legendrep(a0, a1); }\n`;
  for (const [mode, round, tol] of [
    ['f64', (x: number) => x, 1e-14],
    ['f32', Math.fround, 4e-6],
  ] as const) {
    const m = parseWgsl(src, round);
    let worst = 0;
    for (const [l, x, p] of ROWS) {
      if (Math.abs(p) > 1e37) continue; // past f32's range
      const xf = round(x);
      worst = Math.max(worst, err(m.call('__f', l, xf), legendrep(l, xf)));
    }
    t.ok(worst <= tol, `${mode}: max error ${worst.toExponential(2)} ≤ ${tol}`);
  }
  const m = parseWgsl(src, Math.fround);
  t.ok(Number.isNaN(m.call('__f', 1.5, 0.3)), 'a non-integer degree is NaN');
  t.end();
});
