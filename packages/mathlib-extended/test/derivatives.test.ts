/**
 * Ticket 2196: every derivative rule of the extended functions agrees with a
 * central difference. A function without one is listed.
 */

import test from 'tape';
import { composeRegistry, createMath } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';

/** Functions with no derivative rule: `diff` through one is a limit. */
const WITHOUT = [
  // Their derivatives are no functions of the library.
  ...['trigamma', 'riemannZeta', 'dirichletEta'],
  // Of whole numbers.
  ...['besseljzero', 'besseljprimezero', 'besselyzero', 'besselyprimezero'],
  ...['airyaizero', 'airyaiprimezero', 'airybizero', 'airybiprimezero'],
  // Of a list.
  ...['zeros', 'poles'],
];
/** Functions with a rule in their second argument, the first a whole order. */
const ORDERED = /bessel[a-z]$|hankel|legendrep/;
/** Functions with a rule in their first argument, the second a parameter in [0, 1]. */
const ELLIPTIC = ['am', 'sn', 'cn', 'dn'];

type C = { re: number; im: number };
const text = (c: C) => (c.im === 0 ? `(${c.re})` : `(${c.re} + (${c.im}) * i)`);
const NAMES = ['x', 'y', 'u'];

test('2196: each rule is the derivative', t => {
  const libraries = [createExtendedLibrary()];
  const registry = composeRegistry(libraries);
  const math = createMath({ libraries });
  const at = (source: string, args: readonly C[], d = -1): C => {
    const put = source.replace(/\b(d?)([xyu])\b/g, (_, isD: string, name: string) =>
      isD ? (NAMES.indexOf(name) === d ? '1' : '0') : text(args[NAMES.indexOf(name)])
    );
    return { re: math.evaluate(`re(${put})`), im: math.evaluate(`im(${put})`) };
  };
  const ops = new Map(libraries[0].operations.map(o => [o.name, o]));
  const without: string[] = [];
  for (const name of ops.keys()) {
    const rule = registry.getDerivative(name);
    if (!rule) {
      without.push(name);
      continue;
    }
    const arity = registry.getArities(name)[0];
    const call = `${name}(${NAMES.slice(0, arity).join(', ')})`;
    const ordered = ORDERED.test(name);
    const elliptic = ELLIPTIC.includes(name);
    const types = ordered ? ['real', 'complex'] : ['complex', elliptic ? 'real' : 'complex'];
    const analytic = registry.findSignature(name, types.slice(0, arity));
    const points: C[][] = [0.3, -0.25, 0.8, 1.7, -2.3].map((v, n) => {
      const args = ordered ? [n % 3, v] : elliptic ? [v, 0.4] : [v, 2.5 - v / 2];
      return args.slice(0, arity).map(re => ({ re, im: 0 }));
    });
    if (analytic) {
      for (const [re, im] of [
        [0.4, 0.3],
        [-0.6, 0.8],
        [1.5, -0.7],
      ]) {
        const other = ordered ? { re: 2, im: 0 } : { re: 0.7, im: elliptic ? 0 : -im / 2 };
        points.push((ordered ? [other, { re, im }] : [{ re, im }, other]).slice(0, arity));
      }
    }
    let checked = 0;
    const wrong: string[] = [];
    for (const p of points) {
      for (let k = 0; k < arity; k++) {
        if (k === (ordered ? 0 : elliptic ? 1 : -1)) continue;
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
    t.ok(checked >= 2 && wrong.length === 0, `${name}: ${wrong[0] ?? `${checked} checks`}`);
  }
  t.deepEqual(without.sort(), [...WITHOUT].sort(), 'the functions with no rule');
  t.end();
});
