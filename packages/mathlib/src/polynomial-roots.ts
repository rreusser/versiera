/**
 * `roots(p)` (ticket 2563): the set of the complex roots of a polynomial
 * in one variable, each as many times as its multiplicity.
 *
 * The roots are found by the Durand–Kerner (Weierstrass) iteration,
 * adapted from the `durand-kerner` npm module (MIT, © 2013 Mikola
 * Lysenko). What differs from it:
 *
 * - The starting guesses are fixed points on a circle (the module draws
 *   them at random), so the same coefficients give the same roots, and a
 *   slider never makes them flicker.
 * - Zero roots are factored out exactly, and leading coefficients that
 *   are zero lower the degree; the roots the degree lost are `NaN`.
 * - It iterates until the corrections stop shrinking, not to a fixed
 *   `1e-6`, and the members of a cluster closer than a multiple root's
 *   attainable accuracy are replaced by their mean, which is that root to
 *   near rounding (a root of multiplicity m converges only to about
 *   ε^(1/m) on its own).
 *
 * A set is a value of the language and a registered operation returns one
 * number, so `elaborate` reads `roots(p)` as the set of its members:
 * member k is the call `roots(k, c0, c1, …, cn)` of this variadic
 * signature, with the coefficients in increasing degree. The members are
 * computed together: the runtime keeps the last few results, so the n
 * members of one set cost one solve. There is no GPU implementation: the
 * roots are computed once per change of the coefficients, never per pixel.
 */

import { latexOperator } from './latex-notation.js';
import type { MultiTargetOperation } from './operation.js';

type Complex = { re: number; im: number };
type Arg = number | Complex;

const re = (v: Arg): number => (typeof v === 'number' ? v : v.re);
const im = (v: Arg): number => (typeof v === 'number' ? 0 : v.im);

/**
 * The roots of `c[0] + c[1] z + … + c[n] z^n`, as many as `n`: each root
 * as often as its multiplicity, in increasing real part then imaginary
 * part. When the leading coefficients are zero the degree is lower, and
 * the roots it lost are `NaN`; so are all of them when a coefficient is
 * not finite, or when every coefficient is zero.
 */
export function polynomialRoots(coefficients: readonly Arg[]): Complex[] {
  const n = coefficients.length - 1;
  if (n < 1) return [];
  const nan = (): Complex => ({ re: NaN, im: NaN });
  const cr = coefficients.map(re);
  const ci = coefficients.map(im);
  if (!cr.every(Number.isFinite) || !ci.every(Number.isFinite)) {
    return Array.from({ length: n }, nan);
  }
  let top = n;
  while (top >= 0 && cr[top] === 0 && ci[top] === 0) top--;
  if (top < 0) return Array.from({ length: n }, nan);
  let low = 0;
  while (cr[low] === 0 && ci[low] === 0) low++;
  const zeros: Complex[] = Array.from({ length: low }, () => ({ re: 0, im: 0 }));
  const found = solve(cr.slice(low, top + 1), ci.slice(low, top + 1));
  const roots = [...zeros, ...found].sort((a, b) => a.re - b.re || a.im - b.im);
  while (roots.length < n) roots.push(nan());
  return roots;
}

/** The roots of a polynomial whose leading and constant coefficients are not zero. */
function solve(cr: number[], ci: number[]): Complex[] {
  const m = cr.length - 1;
  if (m === 0) return [];
  // Divide by the leading coefficient: a monic polynomial a[0..m], a[m] = 1.
  const lr = cr[m];
  const li = ci[m];
  const ld = lr * lr + li * li;
  const ar = new Float64Array(m + 1);
  const ai = new Float64Array(m + 1);
  for (let k = 0; k < m; k++) {
    ar[k] = (cr[k] * lr + ci[k] * li) / ld;
    ai[k] = (ci[k] * lr - cr[k] * li) / ld;
  }
  ar[m] = 1;
  if (m === 1) return [{ re: -ar[0], im: -ai[0] }];

  // Every root lies within Cauchy's bound 1 + max |a_k|; start on a circle
  // of the geometric mean of the roots' moduli, |a_0|^(1/m), at angles
  // offset from the axes so that no guess starts on a line of symmetry.
  let bound = 0;
  for (let k = 0; k < m; k++) bound = Math.max(bound, Math.hypot(ar[k], ai[k]));
  const radius = Math.min(Math.pow(Math.hypot(ar[0], ai[0]), 1 / m), 1 + bound);
  const zr = new Float64Array(m);
  const zi = new Float64Array(m);
  for (let j = 0; j < m; j++) {
    const angle = (2 * Math.PI * j) / m + 0.4;
    zr[j] = radius * Math.cos(angle);
    zi[j] = radius * Math.sin(angle);
  }

  const scale = Math.max(1, radius);
  const maxIterations = 200 + 50 * m;
  let previous = Infinity;
  let stalled = 0;
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let largest = 0;
    for (let j = 0; j < m; j++) {
      const pr = zr[j];
      const pi = zi[j];
      // p(z_j) by Horner.
      let nr = 1;
      let ni = 0;
      for (let k = m - 1; k >= 0; k--) {
        const t = nr * pr - ni * pi + ar[k];
        ni = nr * pi + ni * pr + ai[k];
        nr = t;
      }
      // Π_{k≠j} (z_j − z_k).
      let dr = 1;
      let di = 0;
      for (let k = 0; k < m; k++) {
        if (k === j) continue;
        const qr = pr - zr[k];
        const qi = pi - zi[k];
        const t = dr * qr - di * qi;
        di = dr * qi + di * qr;
        dr = t;
      }
      const dd = dr * dr + di * di;
      if (!(dd > 0) || !Number.isFinite(dd)) continue;
      const wr = (nr * dr + ni * di) / dd;
      const wi = (ni * dr - nr * di) / dd;
      zr[j] = pr - wr;
      zi[j] = pi - wi;
      largest = Math.max(largest, Math.hypot(wr, wi));
    }
    if (largest <= 4 * Number.EPSILON * scale) break;
    // Near a multiple root the corrections stop shrinking well before
    // they reach rounding: stop once they have not for a while.
    if (largest >= previous) {
      if (++stalled > 8) break;
    } else {
      stalled = 0;
    }
    previous = largest;
  }

  const roots: Complex[] = Array.from(zr, (r, j) => ({ re: r, im: zi[j] }));
  return mergeMultiple(roots, ar, ai, scale);
}

/** `q(z)` for `q` of coefficients `qr + i qi` in increasing degree, and its rounding bound. */
function horner(qr: ArrayLike<number>, qi: ArrayLike<number>, zr: number, zi: number) {
  let vr = 0;
  let vi = 0;
  let bound = 0;
  const modulus = Math.hypot(zr, zi);
  for (let k = qr.length - 1; k >= 0; k--) {
    const t = vr * zr - vi * zi + qr[k];
    vi = vr * zi + vi * zr + qi[k];
    vr = t;
    bound = bound * modulus + Math.hypot(qr[k], qi[k]);
  }
  return { re: vr, im: vi, bound };
}

/** The derivative's coefficients. */
function derivative(qr: ArrayLike<number>, qi: ArrayLike<number>) {
  const n = qr.length - 1;
  const dr = new Float64Array(Math.max(n, 1));
  const di = new Float64Array(Math.max(n, 1));
  for (let k = 1; k <= n; k++) {
    dr[k - 1] = k * qr[k];
    di[k - 1] = k * qi[k];
  }
  return { re: dr, im: di };
}

/**
 * Find the multiple roots and compute each to full accuracy.
 *
 * At a root of multiplicity m the iteration leaves m approximations
 * spread about ε^(1/m) around it (each is an exact root of a polynomial
 * within rounding of p, and no better can be told apart by p alone).
 * Nearby approximations are joined, closest first, when p at their mean
 * is zero to within the rounding of evaluating p there: true of a
 * multiple root, false of two distinct roots however close, where p at
 * the midpoint is about |p'| times half their distance. A joined cluster
 * of m is a simple root of the (m-1)th derivative of p, found from the
 * mean by Newton's method to rounding, and every member takes it.
 */
function mergeMultiple(
  roots: Complex[],
  ar: Float64Array,
  ai: Float64Array,
  scale: number
): Complex[] {
  const m = roots.length;
  const cluster = Array.from({ length: m }, (_, i) => [i]);
  const owner = Array.from({ length: m }, (_, i) => i);
  const pairs: [number, number, number][] = [];
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const d = Math.hypot(roots[i].re - roots[j].re, roots[i].im - roots[j].im);
      if (d < 1e-2 * scale) pairs.push([d, i, j]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const mean = (members: number[]): Complex => {
    let r = 0;
    let i = 0;
    for (const k of members) {
      r += roots[k].re;
      i += roots[k].im;
    }
    return { re: r / members.length, im: i / members.length };
  };
  for (const [, i, j] of pairs) {
    const a = owner[i];
    const b = owner[j];
    if (a === b) continue;
    const joined = [...cluster[a], ...cluster[b]];
    const c = mean(joined);
    const v = horner(ar, ai, c.re, c.im);
    if (Math.hypot(v.re, v.im) > 8 * (m + 1) * Number.EPSILON * v.bound) continue;
    cluster[a] = joined;
    cluster[b] = [];
    for (const k of joined) owner[k] = a;
  }

  // The derivatives of p, as many as the largest cluster needs.
  const derivatives = [{ re: ar as ArrayLike<number>, im: ai as ArrayLike<number> }];
  for (const members of cluster) {
    if (members.length < 2) continue;
    while (derivatives.length <= members.length) {
      const last = derivatives[derivatives.length - 1];
      derivatives.push(derivative(last.re, last.im));
    }
    const q = derivatives[members.length - 1];
    const dq = derivatives[members.length];
    let z = mean(members);
    for (let step = 0; step < 20; step++) {
      const v = horner(q.re, q.im, z.re, z.im);
      const d = horner(dq.re, dq.im, z.re, z.im);
      const dd = d.re * d.re + d.im * d.im;
      if (!(dd > 0)) break;
      const wr = (v.re * d.re + v.im * d.im) / dd;
      const wi = (v.im * d.re - v.re * d.im) / dd;
      // Newton from the mean cannot leave the cluster's neighborhood: if
      // it tries, keep the mean.
      if (Math.hypot(wr, wi) > 1e-2 * scale) break;
      z = { re: z.re - wr, im: z.im - wi };
      if (Math.hypot(wr, wi) <= 2 * Number.EPSILON * Math.max(1, Math.hypot(z.re, z.im))) break;
    }
    for (const k of members) roots[k] = z;
  }
  return roots;
}

/** The last few results computed, newest first: one set's members are read one after another. */
const CACHE_SIZE = 4;

function member() {
  const cache: { input: Float64Array; output: Complex[] }[] = [];
  const same = (input: Float64Array, values: readonly Arg[]): boolean => {
    if (input.length !== 2 * values.length) return false;
    for (let j = 0; j < values.length; j++) {
      if (!Object.is(input[2 * j], re(values[j])) || !Object.is(input[2 * j + 1], im(values[j])))
        return false;
    }
    return true;
  };
  return (k: number, ...coefficients: Arg[]): Complex => {
    if (!Number.isInteger(k) || k < 0 || k >= coefficients.length - 1) return { re: NaN, im: NaN };
    let hit = cache.findIndex(c => same(c.input, coefficients));
    if (hit < 0) {
      const input = new Float64Array(2 * coefficients.length);
      coefficients.forEach((v, j) => {
        input[2 * j] = re(v);
        input[2 * j + 1] = im(v);
      });
      cache.unshift({ input, output: polynomialRoots(coefficients) });
      cache.length = Math.min(cache.length, CACHE_SIZE);
      hit = 0;
    }
    return cache[hit].output[k];
  };
}

/** `roots`, for the complex library. */
export function createPolynomialRootsOperation(): MultiTargetOperation {
  const evaluate = member();
  return {
    name: 'roots',
    fullName: 'Roots of a polynomial',
    documentation:
      'roots(p): the set of the complex roots of the polynomial p, written in its one free variable ' +
      '(roots(x^2 + 2*x + 1) is {-1, -1}, roots(z^3 - 1) the three cube roots of 1). ' +
      'A root of multiplicity m is a member m times; the set has as many members as p’s degree as written, ' +
      'and a root lost because a leading coefficient is zero (a slider at 0) is NaN. ' +
      'The coefficients may be real or complex and may read sliders; found by the Durand–Kerner iteration. ' +
      'Computed on the CPU once each time the coefficients change, and at each sample along an interval they read, where each root is followed as one curve; they cannot depend on the point of the plane.',
    url: 'https://en.wikipedia.org/wiki/Durand%E2%80%93Kerner_method',
    signatures: [
      {
        argTypes: ['real', 'complex'],
        variadic: true,
        returnType: 'complex',
        targets: {
          'js-runtime': {
            evaluate: (...args: unknown[]) => evaluate(...(args as [number, ...Arg[]])),
          },
          latex: latexOperator('roots'),
          string: { codegen: (...args: string[]) => `roots(${args.join(', ')})` },
        },
      },
    ],
  };
}
