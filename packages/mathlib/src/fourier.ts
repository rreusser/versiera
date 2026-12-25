/**
 * `fft(L)` and `ifft(L)` (ticket 2183): the discrete Fourier transform of
 * a list of real or complex numbers, and its inverse, as lists.
 *
 * Convention (numpy's): for a list of length n,
 *
 *     fft(L)[k]  = sum_j L[j] e^{-2πi jk/n}            (unscaled)
 *     ifft(L)[k] = (1/n) sum_j L[j] e^{+2πi jk/n}
 *
 * so `ifft(fft(L))` is `L`. A length that is a power of two is transformed
 * by the radix-2 algorithm; any other length by Bluestein's, which writes
 * the transform as a convolution of a power-of-two length, so every
 * length is O(n log n) and exact to rounding. Nothing is zero-padded.
 *
 * A list is a value of the language and a registered operation returns
 * one number, so `elaborate` reads `fft(L)` as the list of its members:
 * member k is the call `fft(k, x0, x1, …)` of this variadic signature.
 * The members are computed together: the runtime keeps the last few
 * transforms it computed, so the n members of one list cost one
 * transform, not n. There is no GPU implementation: a transform is
 * computed once per change of the list (the uniform stage), never per
 * pixel.
 */

import { latexOperator } from './latex-notation.js';
import type { MultiTargetOperation } from './operation.js';

type Complex = { re: number; im: number };
type Arg = number | Complex;

/**
 * The transform of `re + i im` in place: `sign` -1 forward, +1 inverse
 * (unscaled either way).
 */
export function transform(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  if (n <= 1) return;
  if ((n & (n - 1)) === 0) radix2(re, im, sign);
  else bluestein(re, im, sign);
}

/** Iterative radix-2 Cooley–Tukey, `n` a power of two. */
function radix2(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (sign * 2 * Math.PI) / size;
    for (let k = 0; k < half; k++) {
      // Each twiddle from its own angle: no drift from repeated products.
      const wr = Math.cos(step * k);
      const wi = Math.sin(step * k);
      for (let start = 0; start < n; start += size) {
        const a = start + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Bluestein's algorithm for any `n`: with `jk = (j² + k² - (k - j)²) / 2`,
 * the transform is a chirp times the convolution of the chirped input
 * with the conjugate chirp, done by radix-2 transforms of a power of two
 * at least `2n - 1` long.
 */
function bluestein(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  // The chirp e^{sign πi k²/n}, with k² reduced mod 2n so the angle stays exact.
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const angle = (sign * Math.PI * ((k * k) % (2 * n))) / n;
    cr[k] = Math.cos(angle);
    ci[k] = Math.sin(angle);
  }
  const ar = new Float64Array(m);
  const ai = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    ar[k] = re[k] * cr[k] - im[k] * ci[k];
    ai[k] = re[k] * ci[k] + im[k] * cr[k];
  }
  const br = new Float64Array(m);
  const bi = new Float64Array(m);
  br[0] = cr[0];
  bi[0] = -ci[0];
  for (let k = 1; k < n; k++) {
    br[k] = br[m - k] = cr[k];
    bi[k] = bi[m - k] = -ci[k];
  }
  radix2(ar, ai, -1);
  radix2(br, bi, -1);
  for (let k = 0; k < m; k++) {
    const r = ar[k] * br[k] - ai[k] * bi[k];
    ai[k] = ar[k] * bi[k] + ai[k] * br[k];
    ar[k] = r;
  }
  radix2(ar, ai, 1);
  for (let k = 0; k < n; k++) {
    const r = ar[k] / m;
    const i = ai[k] / m;
    re[k] = r * cr[k] - i * ci[k];
    im[k] = r * ci[k] + i * cr[k];
  }
}

/** The transform of a list of numbers, as numpy's `fft` or `ifft` (scaled by 1/n). */
export function fourier(values: readonly Arg[], inverse: boolean): Complex[] {
  const n = values.length;
  const re = Float64Array.from(values, v => (typeof v === 'number' ? v : v.re));
  const im = Float64Array.from(values, v => (typeof v === 'number' ? 0 : v.im));
  transform(re, im, inverse ? 1 : -1);
  const scale = inverse && n > 0 ? 1 / n : 1;
  return Array.from(re, (r, k) => ({ re: r * scale, im: im[k] * scale }));
}

/** The last few transforms computed, newest first: one list's members are read one after another. */
const CACHE_SIZE = 4;

function memberOf(inverse: boolean) {
  const cache: { input: Float64Array; output: Complex[] }[] = [];
  const same = (input: Float64Array, values: readonly Arg[]): boolean => {
    if (input.length !== 2 * values.length) return false;
    for (let j = 0; j < values.length; j++) {
      const v = values[j];
      const re = typeof v === 'number' ? v : v.re;
      const im = typeof v === 'number' ? 0 : v.im;
      if (!Object.is(input[2 * j], re) || !Object.is(input[2 * j + 1], im)) return false;
    }
    return true;
  };
  return (k: number, ...values: Arg[]): Complex => {
    if (!Number.isInteger(k) || k < 0 || k >= values.length) return { re: NaN, im: NaN };
    let hit = cache.findIndex(c => same(c.input, values));
    if (hit < 0) {
      const input = new Float64Array(2 * values.length);
      values.forEach((v, j) => {
        input[2 * j] = typeof v === 'number' ? v : v.re;
        input[2 * j + 1] = typeof v === 'number' ? 0 : v.im;
      });
      cache.unshift({ input, output: fourier(values, inverse) });
      cache.length = Math.min(cache.length, CACHE_SIZE);
      hit = 0;
    }
    return cache[hit].output[k];
  };
}

function operation(inverse: boolean): MultiTargetOperation {
  const name = inverse ? 'ifft' : 'fft';
  const member = memberOf(inverse);
  return {
    name,
    fullName: inverse ? 'Inverse discrete Fourier transform' : 'Discrete Fourier transform',
    documentation: inverse
      ? 'ifft(L): the list of the inverse discrete Fourier transform of the list L of n real or complex numbers, ' +
        'member k = (1/n) Σⱼ L[j] e^(2πi jk/n), so ifft(fft(L)) is L (numpy’s convention). ' +
        'Any length, in O(n log n): a power of two by radix 2, any other by Bluestein’s algorithm, never padded. ' +
        'Computed on the CPU once each time the list changes; the list’s members cannot depend on the point of the plane or a curve’s parameter.'
      : 'fft(L): the list of the discrete Fourier coefficients of the list L of n real or complex numbers, ' +
        'member k = Σⱼ L[j] e^(−2πi jk/n), unscaled (numpy’s convention); ifft inverts it. ' +
        'Any length, in O(n log n): a power of two by radix 2, any other by Bluestein’s algorithm, never padded. ' +
        'Computed on the CPU once each time the list changes; the list’s members cannot depend on the point of the plane or a curve’s parameter.',
    url: 'https://en.wikipedia.org/wiki/Discrete_Fourier_transform',
    signatures: [
      {
        argTypes: ['real', 'complex'],
        variadic: true,
        points: true,
        returnType: 'complex',
        targets: {
          'js-runtime': {
            evaluate: (...args: unknown[]) => member(...(args as [number, ...Arg[]])),
          },
          latex: latexOperator(name),
          string: { codegen: (...args: string[]) => `${name}(${args.join(', ')})` },
        },
      },
    ],
  };
}

/** `fft` and `ifft`, for the complex library. */
export function createFourierOperations(): MultiTargetOperation[] {
  return [operation(false), operation(true)];
}

/** Whether a library function is one of these, which `elaborate` reads as a list. */
export function isFourierName(name: string): name is 'fft' | 'ifft' {
  return name === 'fft' || name === 'ifft';
}
