/**
 * Zeros of the Bessel and Airy functions and their derivatives (ticket
 * 1217): the kernels of `src/numerics/zeros.ts`, imported directly.
 *
 * References: `zeros-reference.json`, written by `zeros-reference.py` from
 * the functions' power series at 340 digits (Airy for n = 1…100; Bessel
 * for orders up to 60 and indices up to 100), and `bessel-zeros.json`,
 * written by `bessel-reference.py` with mpmath. Errors are relative.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import * as zeros from '../../src/numerics/zeros.js';
import { airyAi } from '../../src/numerics/airy.js';
import { parseWgsl } from '../wgsl-eval.js';

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
const TABLE = read('zeros-reference');
const MPMATH: [number, number, number][] = read('bessel-zeros');

const AIRY = ['airyaizero', 'airyaiprimezero', 'airybizero', 'airybiprimezero'] as const;
const BESSEL = ['besseljzero', 'besselyzero', 'besseljprimezero', 'besselyprimezero'] as const;

const relative = (got: number, want: number) =>
  want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want);
const worstOf = (errors: number[]) =>
  errors.reduce((w, e) => (Number.isNaN(e) || e > w ? e : w), 0);

test('zeros of Ai, Ai′, Bi, Bi′: n = 1…100', t => {
  for (const name of AIRY) {
    const want: number[] = TABLE[name];
    const worst = worstOf(want.map((z, k) => relative(zeros[name](k + 1), z)));
    t.equal(want.length, 100);
    t.ok(worst < 1e-15, `${name}: ${worst.toExponential(2)}`);
    for (const n of [0, -1, 1.5, NaN, Infinity])
      t.ok(Number.isNaN(zeros[name](n)), `${name}(${n})`);
  }
  t.ok(Math.abs(airyAi(zeros.airyaizero(5000))) < 1e-10, 'a far zero, from the series alone');
  t.end();
});

test('zeros of J, Y, J′, Y′', t => {
  for (const name of BESSEL) {
    const rows: [number, number, number][] = TABLE[name];
    const worst = worstOf(rows.map(([n, k, z]) => relative(zeros[name](n, k), z)));
    t.ok(rows.length > 50 && worst < 1e-14, `${name}: ${worst.toExponential(2)}, ${rows.length}`);
    for (const [n, k] of [
      [1.5, 2],
      [1, 0],
      [-1, 1],
      [1001, 1],
      [1, 1001],
    ])
      t.ok(Number.isNaN(zeros[name](n, k)), `${name}(${n}, ${k}) is NaN`);
  }
  const worst = worstOf(MPMATH.map(([n, k, z]) => relative(zeros.besseljzero(n, k), z)));
  t.ok(worst < 1e-14, `besseljzero against mpmath: ${worst.toExponential(2)}`);
  t.equal(zeros.besseljprimezero(0, 1), 0, 'J₀′ is 0 at 0');
  t.end();
});

test('the zeros interlace at every order and index computed', t => {
  // DLMF 10.21.3: j′ₙₖ < yₙₖ < y′ₙₖ < jₙₖ < j′ₙ,ₖ₊₁ for n > 0; no zero is skipped.
  const { besseljzero: j, besselyzero: y, besseljprimezero: jp, besselyprimezero: yp } = zeros;
  for (const n of [1, 2, 7, 40, 300, 1000]) {
    for (const k of [1, 2, 3, 25, 400, 999]) {
      const row = [n, jp(n, k), y(n, k), yp(n, k), j(n, k), jp(n, k + 1)];
      t.ok(
        row.every((v, i) => i === 0 || v >= row[i - 1]),
        `n = ${n}, k = ${k}: ${row.map(v => v.toFixed(2)).join(' < ')}`
      );
    }
  }
  t.end();
});

test('the Airy zeros in WGSL', t => {
  for (const name of AIRY) {
    const w = zeros.AIRY_ZERO_WGSL[name];
    const source = `${Object.values(w.helpers).join('\n\n')}\nfn __f(a0: f32) -> f32 { return ${w.name}(a0); }\n`;
    const f = parseWgsl(source, Math.fround);
    const want: number[] = TABLE[name];
    const worst = worstOf(want.map((z, k) => relative(f.call('__f', k + 1), z)));
    t.ok(worst < 4e-7, `${name}: ${worst.toExponential(2)}`);
    for (const n of [0, -1, 1.5]) t.ok(Number.isNaN(f.call('__f', n)), `${name}(${n}) is NaN`);
  }
  t.end();
});
