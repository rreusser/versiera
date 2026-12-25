/**
 * `zeros` and `poles` in the extended library (ticket 2568): the adapter
 * between the AAA kernel in `./numerics/aaa.ts` and the registry.
 *
 * Each is a set whose members are known only when it runs, so the
 * registered signature computes one member: `zeros(k, z1, …, zM, f1, …,
 * fM)` is the `k`-th zero of the AAA approximant through the samples
 * `f_i = f(z_i)`, in a fixed order, and NaN past the last; `k = -1` gives
 * how many there are. The elaborator builds the set from these calls. One
 * AAA run answers every member of both sets: the last few are cached.
 */

import { latexOperator, type MultiTargetOperation } from '@versiera/mathlib';
import { AAA_MMAX, aaa, poles, zeros, type Interleaved } from './numerics/aaa.js';

interface Complex {
  re: number;
  im: number;
}

type Arg = number | Complex;

const re = (v: Arg): number => (typeof v === 'number' ? v : v.re);
const im = (v: Arg): number => (typeof v === 'number' ? 0 : v.im);

/** Zeros and poles, sorted by real part, then imaginary part. */
interface Solved {
  zeros: Interleaved;
  poles: Interleaved;
}

const sorted = (a: Interleaved): Interleaved => {
  const order = Array.from({ length: a.length / 2 }, (_, k) => k).sort(
    (i, j) => a[2 * i] - a[2 * j] || a[2 * i + 1] - a[2 * j + 1]
  );
  const out = new Float64Array(a.length);
  order.forEach((i, k) => {
    out[2 * k] = a[2 * i];
    out[2 * k + 1] = a[2 * i + 1];
  });
  return out;
};

/** The last few inputs solved, newest first: one set's members are read one after another. */
const CACHE_SIZE = 4;
const cache: { input: Float64Array; output: Solved }[] = [];

function solve(samples: readonly Arg[]): Solved {
  const n = samples.length;
  const same = (input: Float64Array) => {
    if (input.length !== 2 * n) return false;
    for (let j = 0; j < n; j++) {
      if (!Object.is(input[2 * j], re(samples[j])) || !Object.is(input[2 * j + 1], im(samples[j])))
        return false;
    }
    return true;
  };
  const hit = cache.findIndex(c => same(c.input));
  if (hit >= 0) return cache[hit].output;
  const input = new Float64Array(2 * n);
  samples.forEach((v, j) => {
    input[2 * j] = re(v);
    input[2 * j + 1] = im(v);
  });
  const M = Math.floor(n / 2);
  const r = aaa(input.subarray(0, 2 * M), input.subarray(2 * M, 4 * M));
  const output = { zeros: sorted(zeros(r)), poles: sorted(poles(r)) };
  cache.unshift({ input, output });
  cache.length = Math.min(cache.length, CACHE_SIZE);
  return output;
}

/** The most members either set can have from `samples` points: one fewer than AAA's support points. */
export function aaaMostMembers(samples: number): number {
  return Math.max(0, Math.min(samples, AAA_MMAX) - 1);
}

function operation(
  name: 'zeros' | 'poles',
  fullName: string,
  documentation: string
): MultiTargetOperation {
  const evaluate = (k: number, ...samples: Arg[]): Complex => {
    const found = solve(samples)[name];
    if (k === -1) return { re: found.length / 2, im: 0 };
    if (!Number.isInteger(k) || k < 0 || 2 * k >= found.length) return { re: NaN, im: NaN };
    return { re: found[2 * k], im: found[2 * k + 1] };
  };
  return {
    name,
    fullName,
    documentation,
    url: 'https://doi.org/10.1137/16M1106122',
    signatures: [
      {
        argTypes: ['real', 'complex'],
        variadic: true,
        returnType: 'complex',
        targets: {
          'js-runtime': {
            evaluate: (...args: unknown[]) => evaluate(...(args as [number, ...Arg[]])),
          },
          latex: latexOperator(name),
          string: { codegen: (...args: string[]) => `${name}(${args.join(', ')})` },
        },
      },
    ],
  };
}

const ABOUT =
  'Computed on the CPU by the AAA algorithm (Nakatsukasa, Sète and Trefethen, 2018): f is sampled at the points of Z, ' +
  'a rational function is fitted to the samples to 13 digits with at most 100 support points, and its spurious ' +
  'pole–zero pairs (Froissart doublets) are removed. Its zeros and poles are close to f’s inside the region Z ' +
  'surrounds or covers; outside it they only approximate f’s far away and may be spurious, so keep the ones you ' +
  'want with a condition. f is written in its one free variable; Z is a list or set of complex numbers that may read ' +
  'sliders, not the point of the plane or a curve’s parameter. Samples where f is not finite are left out.';

/** `zeros` and `poles`, for the extended library. */
export function createAaaOperations(): MultiTargetOperation[] {
  return [
    operation(
      'zeros',
      'Zeros of a function, by rational approximation',
      'zeros(f, Z): the set of the complex zeros of f near the sample points Z ' +
        '(zeros(sin(z), [3*exp(2*pi*i*k/100) : k in 0..99]) is {-π, 0, π}). ' +
        ABOUT
    ),
    operation(
      'poles',
      'Poles of a function, by rational approximation',
      'poles(f, Z): the set of the complex poles of f near the sample points Z ' +
        '(poles(tan(z), [3*exp(2*pi*i*k/100) : k in 0..99]) is {-π/2, π/2} and poles past the circle). ' +
        ABOUT
    ),
  ];
}
