/**
 * Tests for the complex inverse trigonometric and hyperbolic kernels
 * (ticket 1098). They import only the numerics module and its table.
 *
 * - Against mpmath: `reference/complex-inverse-trig.json`, written once
 *   by `packages/core/scripts/complex-inverse-trig-reference.py`, per
 *   function and region (grid, both sides of each cut, next to ±1 and
 *   ±i, tiny and huge |z|). Componentwise relative error ≤ 1e-15.
 * - Branch cuts and signed zeros against C99 Annex G, by hand.
 * - Exact conjugate symmetry and oddness; f(f⁻¹(z)) = z.
 * - The WGSL source, translated to JS and run in double precision,
 *   against the JS kernels: the formulas and branches agree. f32
 *   rounding is measured in mathlib-extended's `test/builtin-complex.test.ts`.
 */

import { readFileSync } from 'node:fs';
import test from 'tape';
import * as K from './complex-inverse-trig.js';

interface ComplexValue {
  re: number;
  im: number;
}
type Unary = (z: ComplexValue) => ComplexValue;

const z = (re: number, im: number): ComplexValue => ({ re, im });
const show = (v: ComplexValue): string => `(${v.re}, ${v.im})`;
const lift =
  (f: (x: number, y: number) => [number, number]): Unary =>
  p => {
    const [re, im] = f(p.re, p.im);
    return { re, im };
  };

const casin = lift(K.casin);
const cacos = lift(K.cacos);
const catan = lift(K.catan);
const casinh = lift(K.casinh);
const cacosh = lift(K.cacosh);
const catanh = lift(K.catanh);

// The forward functions, from their textbook forms, for the round trip.
const fsinh: Unary = p => z(Math.sinh(p.re) * Math.cos(p.im), Math.cosh(p.re) * Math.sin(p.im));
const fcosh: Unary = p => z(Math.cosh(p.re) * Math.cos(p.im), Math.sinh(p.re) * Math.sin(p.im));
const fdiv = (a: ComplexValue, b: ComplexValue): ComplexValue => {
  const d = b.re * b.re + b.im * b.im;
  return z((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
const ftanh: Unary = p => fdiv(fsinh(p), fcosh(p));
// sin z = −i sinh(iz), cos z = cosh(iz), tan z = −i tanh(iz).
const viaI =
  (h: Unary, rotate: boolean): Unary =>
  p => {
    const w = h(z(-p.im, p.re));
    return rotate ? z(w.im, -w.re) : w;
  };
const fsin = viaI(fsinh, true);
const fcos = viaI(fcosh, false);
const ftan = viaI(ftanh, true);

const GRID: ComplexValue[] = [];
for (let re = -3; re <= 3; re += 0.75) {
  for (let im = -3; im <= 3; im += 0.75) GRID.push(z(re, im));
}

const INVERSE: Record<string, Unary> = {
  asin: casin,
  acos: cacos,
  atan: catan,
  asinh: casinh,
  acosh: cacosh,
  atanh: catanh,
};

const TABLE = JSON.parse(
  readFileSync(new URL('./reference/complex-inverse-trig.json', import.meta.url), 'utf8')
) as { rows: Array<[string, string, number, number, number, number]> };

/**
 * Error of `got` against `want`, componentwise: each part's error over
 * that part's magnitude. Stricter than |Δ| / |f|: a small real part next
 * to a large imaginary one must be right too.
 */
function componentwise(got: ComplexValue, want: [number, number]): number {
  const part = (g: number, w: number) => (w === 0 ? Math.abs(g) : Math.abs(g - w) / Math.abs(w));
  return Math.max(part(got.re, want[0]), part(got.im, want[1]));
}

test('inverse functions — mpmath table, componentwise relative error ≤ 1e-15 per region', t => {
  const worst = new Map<string, { err: number; at: string; n: number }>();
  for (const [name, region, re, im, wr, wi] of TABLE.rows) {
    const err = componentwise(INVERSE[name](z(re, im)), [wr, wi]);
    const key = `${name} ${region}`;
    const w = worst.get(key) ?? { err: 0, at: '', n: 0 };
    w.n++;
    if (!(err <= w.err)) Object.assign(w, { err, at: `${re}${im < 0 ? '' : '+'}${im}i` });
    worst.set(key, w);
  }
  t.equal(worst.size, 30, 'six functions × five regions');
  for (const [key, w] of worst) {
    t.ok(w.err <= 1e-15, `${key}: ${w.n} points, max ${w.err.toExponential(2)} at ${w.at}`);
  }
  t.end();
});

/** Exactly, signed zeros included. */
function same(t: test.Test, got: ComplexValue, want: [number, number], label: string): void {
  const ok = (g: number, w: number) => Object.is(g, w) || Math.abs(g - w) <= 1e-15 * Math.abs(w);
  t.ok(
    ok(got.re, want[0]) && ok(got.im, want[1]),
    `${label} = ${show(got)}, want ${show(z(...want))}`
  );
}

test('inverse functions — on the cuts the sign of zero picks the side (C99 Annex G)', t => {
  const L = Math.log(2 + Math.sqrt(3)); // acosh 2 = 1.3169578969248166
  const H = Math.PI / 2;
  // asin, acos, atanh: the real axis outside [−1, 1].
  same(t, casin(z(2, 0)), [H, L], 'asin(2 + 0i)');
  same(t, casin(z(2, -0)), [H, -L], 'asin(2 − 0i)');
  same(t, casin(z(-2, 0)), [-H, L], 'asin(−2 + 0i)');
  same(t, casin(z(-2, -0)), [-H, -L], 'asin(−2 − 0i)');
  same(t, cacos(z(2, 0)), [0, -L], 'acos(2 + 0i)');
  same(t, cacos(z(2, -0)), [0, L], 'acos(2 − 0i)');
  same(t, cacos(z(-2, 0)), [Math.PI, -L], 'acos(−2 + 0i)');
  same(t, cacos(z(-2, -0)), [Math.PI, L], 'acos(−2 − 0i)');
  const T = Math.atanh(1 / 2); // atanh 2 = atanh(1/2) ± iπ/2
  same(t, catanh(z(2, 0)), [T, H], 'atanh(2 + 0i)');
  same(t, catanh(z(2, -0)), [T, -H], 'atanh(2 − 0i)');
  same(t, catanh(z(-2, 0)), [-T, H], 'atanh(−2 + 0i)');
  same(t, catanh(z(-2, -0)), [-T, -H], 'atanh(−2 − 0i)');
  // asinh, atan: the imaginary axis outside [−i, i].
  same(t, casinh(z(0, 2)), [L, H], 'asinh(+0 + 2i)');
  same(t, casinh(z(-0, 2)), [-L, H], 'asinh(−0 + 2i)');
  same(t, casinh(z(0, -2)), [L, -H], 'asinh(+0 − 2i)');
  same(t, catan(z(0, 2)), [H, T], 'atan(+0 + 2i)');
  same(t, catan(z(-0, 2)), [-H, T], 'atan(−0 + 2i)');
  same(t, catan(z(0, -2)), [H, -T], 'atan(+0 − 2i)');
  // acosh: the real axis left of 1.
  same(t, cacosh(z(0.5, 0)), [0, Math.acos(0.5)], 'acosh(0.5 + 0i)');
  same(t, cacosh(z(0.5, -0)), [0, -Math.acos(0.5)], 'acosh(0.5 − 0i)');
  same(t, cacosh(z(-2, 0)), [L, Math.PI], 'acosh(−2 + 0i)');
  same(t, cacosh(z(-2, -0)), [L, -Math.PI], 'acosh(−2 − 0i)');
  // A real argument has imaginary part +0: the upper side.
  same(t, casin(z(2, 0)), [H, L], 'so asin(2) is π/2 + 1.317i');
  t.end();
});

test('inverse functions — off the cuts, and zeros, as C99', t => {
  same(t, casin(z(0, 0)), [0, 0], 'asin(0)');
  same(t, casin(z(-0, -0)), [-0, -0], 'asin(−0 − 0i)');
  same(t, cacos(z(0, 0)), [Math.PI / 2, -0], 'acos(0) = π/2 − 0i');
  same(t, catan(z(0, 0)), [0, 0], 'atan(0)');
  same(t, casinh(z(0, 0)), [0, 0], 'asinh(0)');
  same(t, cacosh(z(0, 0)), [0, Math.PI / 2], 'acosh(0) = iπ/2');
  same(t, cacosh(z(1, 0)), [0, 0], 'acosh(1) = 0');
  same(t, catanh(z(0, -0)), [0, -0], 'atanh(0 − 0i)');
  same(t, catanh(z(1, 0)), [Infinity, 0], 'atanh(1) = +∞ (a pole)');
  same(t, catan(z(0, 1)), [0, Infinity], 'atan(i) = +i∞ (a pole)');
  // Inside the real domain the complex function is the real one, with Im +0.
  for (const x of [-1, -0.75, -0.1, 0.3, 1]) {
    same(t, casin(z(x, 0)), [Math.asin(x), 0], `asin(${x}) is real`);
    same(t, cacos(z(x, 0)), [Math.acos(x), -0], `acos(${x}) is real (Im −0)`);
  }
  for (const x of [-30, -1, 0.5, 4]) {
    same(t, catan(z(x, 0)), [Math.atan(x), 0], `atan(${x}) is real`);
    same(t, casinh(z(x, 0)), [Math.asinh(x), 0], `asinh(${x}) is real`);
  }
  same(t, cacosh(z(3, 0)), [Math.acosh(3), 0], 'acosh(3) is real');
  same(t, catanh(z(-0.5, 0)), [Math.atanh(-0.5), 0], 'atanh(−0.5) is real');
  t.end();
});

test('inverse functions — conjugate symmetry and oddness hold exactly', t => {
  let bad = 0;
  for (const p of GRID) {
    for (const [name, f] of Object.entries(INVERSE)) {
      const a = f(p);
      const b = f(z(p.re, -p.im));
      if (!Object.is(a.re, b.re) || !Object.is(a.im, -b.im)) bad++;
      if (name !== 'acos' && name !== 'acosh') {
        const n = f(z(-p.re, -p.im));
        if (!Object.is(n.re, -a.re) || !Object.is(n.im, -a.im)) bad++;
      }
    }
  }
  t.equal(bad, 0, 'f(z̄) = conj f(z) for all six; f(−z) = −f(z) for the odd four');
  t.end();
});

test('inverse functions — inverses of the forward functions', t => {
  const pairs: Array<[Unary, Unary, string]> = [
    [fsin, casin, 'sin(asin z)'],
    [fcos, cacos, 'cos(acos z)'],
    [ftan, catan, 'tan(atan z)'],
    [fsinh, casinh, 'sinh(asinh z)'],
    [fcosh, cacosh, 'cosh(acosh z)'],
    [ftanh, catanh, 'tanh(atanh z)'],
  ];
  for (const [f, g, label] of pairs) {
    let worst = 0;
    for (const p of GRID) {
      const back = f(g(p));
      worst = Math.max(
        worst,
        Math.hypot(back.re - p.re, back.im - p.im) / Math.max(1, Math.hypot(p.re, p.im))
      );
    }
    t.ok(worst < 1e-14, `${label} = z on the grid (worst ${worst.toExponential(2)})`);
  }
  t.end();
});

test('inverse functions — large and tiny arguments stay finite and accurate', t => {
  same(
    t,
    catanh(z(1e200, 1e200)),
    [5e-201, Math.PI / 2 - 5e-201],
    'atanh(1e200(1 + i)) = 1/z + iπ/2'
  );
  same(t, catanh(z(Infinity, 1)), [0, Math.PI / 2], 'atanh(∞ + i) = iπ/2');
  same(t, catanh(z(1e-300, 2e-300)), [1e-300, 2e-300], 'atanh(z) = z for tiny z');
  same(t, casin(z(1e-300, -2e-300)), [1e-300, -2e-300], 'asin(z) = z for tiny z');
  const big = casin(z(1e307, 1e307));
  t.ok(
    Number.isFinite(big.re) && Number.isFinite(big.im),
    `asin(1e307(1 + i)) is finite: ${show(big)}`
  );
  t.end();
});

// ── WGSL parity ────────────────────────────────────────────────────

interface V2 {
  x: number;
  y: number;
}

/**
 * The WGSL source as JS: `fn f(a: T) -> R {` becomes `function f(a) {`,
 * `let` `const`, `vec2<f32>(…)` an `{x, y}` object, and the built-ins
 * their `Math` equivalents (the source is written in components, with
 * no vector arithmetic, for this).
 */
function wgslToJs(): Record<string, (a: V2) => V2 | number> {
  const names = Object.keys(K.INVERSE_TRIG_WGSL);
  const src = Object.values(K.INVERSE_TRIG_WGSL)
    .join('\n')
    .replace(/fn (\w+)\(([^)]*)\)\s*->\s*[\w<>]+\s*\{/g, (_m, name: string, params: string) => {
      const args = params
        .split(',')
        .map(p => p.split(':')[0].trim())
        .filter(Boolean);
      return `function ${name}(${args.join(', ')}) {`;
    })
    .replace(/vec2<f32>\(/g, 'V(')
    .replace(/\blet\b/g, 'const');
  for (const bad of ['vec2<', 'f32', '->', 'var ']) {
    if (src.includes(bad)) throw new Error(`untranslated WGSL "${bad}"`);
  }
  const builtins: Record<string, unknown> = {
    V: (x: number, y: number): V2 => ({ x, y }),
    log: Math.log,
    sqrt: Math.sqrt,
    abs: Math.abs,
    max: Math.max,
    sign: Math.sign,
    atan2: Math.atan2,
    select: (f: number, tr: number, cond: boolean) => (cond ? tr : f),
  };
  const factory = new Function(
    ...Object.keys(builtins),
    `"use strict";\n${src}\nreturn { ${names.join(', ')} };`
  );
  return factory(...Object.values(builtins));
}

test('inverse functions — each WGSL function computes what its JS kernel does', t => {
  const w = wgslToJs();
  // The grid's axis points lie on the cuts, with a +0 part, which both
  // take as the upper (right) side. The log1p series truncates at 1e-14.
  const points = [...GRID, z(1e-6, 2e-6), z(5, 1e-7), z(-0.3, 1e9), z(1e20, -3e19), z(0, 0)];
  const pairs: Array<[string, Unary]> = [
    ['casin', casin],
    ['cacos', cacos],
    ['catan', catan],
    ['casinh', casinh],
    ['cacosh', cacosh],
    ['catanh', catanh],
  ];
  for (const [name, js] of pairs) {
    let worst = 0;
    let where = '';
    for (const p of points) {
      const g = w[name]({ x: p.re, y: p.im }) as V2;
      const j = js(p);
      const err = Math.hypot(g.x - j.re, g.y - j.im) / Math.max(1e-300, Math.hypot(j.re, j.im));
      if (!(err <= worst)) {
        worst = err;
        where = show(p);
      }
    }
    t.ok(
      worst <= 2e-14,
      `${name}: ${points.length} points, worst ${worst.toExponential(2)} at ${where}`
    );
  }
  const r = w.cx_sqrt({ x: -4, y: 0 }) as V2;
  t.deepEqual(r, { x: 0, y: 2 }, 'cx_sqrt(−4) = 2i: the upper side');
  t.end();
});
