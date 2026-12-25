/**
 * The Airy functions in the extended library (ticket 1103): the adapter
 * between the kernels in `./numerics/airy.ts`, which know nothing of
 * Versiera, and the registry. It supplies the metadata, the real JS
 * functions for `functions`, the real WGSL emits and the
 * `(name, ['complex'])` signatures.
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import {
  AIRY_WGSL,
  type AiryWgsl,
  type Pair,
  airyAi,
  airyAiComplex,
  airyAiPrime,
  airyAiPrimeComplex,
  airyBi,
  airyBiComplex,
  airyBiPrime,
  airyBiPrimeComplex,
} from './numerics/airy.js';

import {
  AIRY_ZERO_WGSL,
  airyaiprimezero,
  airyaizero,
  airybiprimezero,
  airybizero,
} from './numerics/zeros.js';

interface Complex {
  re: number;
  im: number;
}

const NAMES = ['airyai', 'airyaiprime', 'airybi', 'airybiprime'] as const;
const REAL = [airyAi, airyAiPrime, airyBi, airyBiPrime];
const COMPLEX = [airyAiComplex, airyAiPrimeComplex, airyBiComplex, airyBiPrimeComplex];
const ABOUT = [
  ['Airy function Ai', 'Ai(x), the solution of y″ = x y that decays as x → +∞.'],
  ['Derivative of the Airy function Ai', 'Ai′(x), the derivative of Ai.'],
  [
    'Airy function Bi',
    'Bi(x), the solution of y″ = x y that grows as x → +∞, a quarter period out of phase with Ai as x → −∞.',
  ],
  ['Derivative of the Airy function Bi', 'Bi′(x), the derivative of Bi.'],
] as const;

/** A WGSL call. `{ code }`, not a bare string: ticket 0288. */
function shader(w: AiryWgsl): ShaderImpl {
  return {
    codegen: (x: string): CodeGenResult => ({ code: `${w.name}(${x})` }),
    helpers: w.helpers,
    helperDependencies: w.dependencies,
  };
}

function asPair(v: unknown): Pair {
  if (typeof v === 'number') return [v, 0];
  const z = v as Complex;
  return [z.re, z.im];
}

/** The n-th zeros (ticket 1217), in the order of `NAMES`. */
const ZEROS = { airyaizero, airyaiprimezero, airybizero, airybiprimezero };
type ZeroName = keyof typeof ZEROS;
const ZERO_NAMES = Object.keys(ZEROS) as ZeroName[];
const ZERO_OF = ['Ai', 'Ai′', 'Bi', 'Bi′'];

/** The real functions, in stdlib's `functions` shape. */
export const AIRY_FUNCTIONS = Object.fromEntries([
  ...NAMES.map((name, kind) => [
    name,
    {
      name,
      fullName: ABOUT[kind][0],
      documentation: `${ABOUT[kind][1]} Series near the origin, Gauss–Laguerre quadrature of the Bessel-K integral beyond; real arithmetic for x ≥ 0.`,
      arity: 1,
      func: REAL[kind],
      url: 'https://dlmf.nist.gov/9.2',
    },
  ]),
  ...ZERO_NAMES.map((name, kind) => [
    name,
    {
      name,
      fullName: `Zeros of the Airy function ${ZERO_OF[kind]}`,
      documentation: `The n-th real zero of ${ZERO_OF[kind]}, counted from 0 toward −∞, for an integer n ≥ 1 (NaN otherwise). Every one is negative.`,
      arity: 1,
      func: ZEROS[name],
      url: 'https://dlmf.nist.gov/9.9',
    },
  ]),
]);

/** The real WGSL emits, by name. */
export const AIRY_SHADERS: Record<string, ShaderImpl> = Object.fromEntries([
  ...NAMES.map(name => [name, shader(AIRY_WGSL[name].real)]),
  ...ZERO_NAMES.map(name => [name, shader(AIRY_ZERO_WGSL[name])]),
]);

/** The `(name, ['complex'])` signatures, in `COMPLEX_SIGNATURES`' shape. */
export const AIRY_COMPLEX_SIGNATURES: Record<
  string,
  { evaluate: (z: unknown) => Complex; wgsl: ShaderImpl; documentation: string }
> = Object.fromEntries(
  NAMES.map((name, kind) => [
    name,
    {
      evaluate: (z: unknown) => {
        const [re, im] = COMPLEX[kind](asPair(z));
        return { re, im };
      },
      wgsl: shader(AIRY_WGSL[name].complex),
      documentation:
        'For complex z: the same series and quadrature for |arg z| ≤ 2π/3, the connection formula Ai(z) + ωAi(ωz) + ω̄Ai(ω̄z) = 0 beyond (ω = e^(2πi/3)).',
    },
  ])
);
