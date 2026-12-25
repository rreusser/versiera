/**
 * Ticket 2196: every built-in derivative rule agrees with a central
 * difference, on the real axis and, where the function has a complex
 * signature and is analytic, off it. An operation without a rule is listed.
 */

import test from 'tape';
import { createMath } from '../api/math.js';
import { composeRegistry } from './compose-registry.js';

/** Operations with no derivative rule: `diff` through one is a limit. */
const WITHOUT = [
  // Of whole numbers: no derivative rule without digamma.
  ...['factorial', 'binomial', 'gcd', 'lcm'],
  // Not numbers in, number out.
  ...['text$same', 'inpolygon', 'polydist', 'fft', 'ifft', 'roots'],
];

type C = { re: number; im: number };
const text = (c: C) => (c.im === 0 ? `(${c.re})` : `(${c.re} + (${c.im}) * i)`);
const NAMES = ['x', 'y', 'u'];

test('2196: each rule is the derivative', t => {
  const registry = composeRegistry();
  const math = createMath();
  const at = (source: string, args: readonly C[], d = -1): C => {
    const put = source.replace(/\b(d?)([xyu])\b/g, (_, isD: string, name: string) =>
      isD ? (NAMES.indexOf(name) === d ? '1' : '0') : text(args[NAMES.indexOf(name)])
    );
    return { re: math.evaluate(`re(${put})`), im: math.evaluate(`im(${put})`) };
  };
  const ops = new Map(registry.getLibraries().flatMap(l => l.operations.map(o => [o.name, o])));
  const without: string[] = [];
  for (const name of ops.keys()) {
    const rule = registry.getDerivative(name);
    if (!rule) {
      without.push(name);
      continue;
    }
    const arity = registry.getArities(name)[0];
    const call = `${name}(${NAMES.slice(0, arity).join(', ')})`;
    const analytic = !rule.alongReal && registry.findSignature(name, Array(arity).fill('complex'));
    const points: C[][] = [0.3, -0.45, 0.8, 1.7, -2.3].map(v =>
      [v, 1.3 - v / 2, 2.1].slice(0, arity).map(re => ({ re, im: 0 }))
    );
    if (analytic) {
      for (const [re, im] of [
        [0.4, 0.3],
        [-0.6, 0.8],
        [1.5, -0.7],
      ]) {
        points.push(
          [
            { re, im },
            { re: 0.7, im: -im / 2 },
          ].slice(0, arity)
        );
      }
    }
    let checked = 0;
    const wrong: string[] = [];
    for (const p of points) {
      for (let k = 0; k < arity; k++) {
        const h = 1e-3;
        const f = (s: number) =>
          at(
            call,
            p.map((c, j) => (j === k ? { re: c.re + s * h, im: c.im } : c))
          );
        const [a, b, c, d] = [f(-2), f(-1), f(1), f(2)];
        const want = {
          re: (a.re - 8 * b.re + 8 * c.re - d.re) / (12 * h),
          im: (a.im - 8 * b.im + 8 * c.im - d.im) / (12 * h),
        };
        if (!Number.isFinite(want.re) || !Number.isFinite(want.im)) continue;
        const got = at(rule.tangent, p, k);
        const off = Math.hypot(got.re - want.re, got.im - want.im);
        checked++;
        if (!(off <= 1e-7 * (1 + Math.hypot(want.re, want.im)))) {
          wrong.push(
            `at ${p.map(text).join(', ')} in ${NAMES[k]}: ${text(got)}, not ${text(want)}`
          );
        }
      }
    }
    t.ok(checked >= arity * 2 && wrong.length === 0, `${name}: ${wrong[0] ?? `${checked} checks`}`);
  }
  t.deepEqual(without.sort(), [...WITHOUT].sort(), 'the operations with no rule');
  t.end();
});
