import besselj0 from '@stdlib/math/base/special/besselj0';
import besselj1 from '@stdlib/math/base/special/besselj1';
import bessely0 from '@stdlib/math/base/special/bessely0';
import bessely1 from '@stdlib/math/base/special/bessely1';
import digamma from '@stdlib/math/base/special/digamma';
import dirichletEta from '@stdlib/math/base/special/dirichlet-eta';
import { beta } from './beta.js';
import { EXTENDED_DERIVATIVES } from './derivatives.js';
import ellipe from '@stdlib/math/base/special/ellipe';
import ellipk from '@stdlib/math/base/special/ellipk';
import { JACOBI_REAL_CPU, JACOBI_REAL_SHADERS, JACOBI_SIGNATURES } from './jacobi.js';
import erf from '@stdlib/math/base/special/erf';
import erfc from '@stdlib/math/base/special/erfc';
import fresnelc from '@stdlib/math/base/special/fresnelc';
import fresnels from '@stdlib/math/base/special/fresnels';
import gamma from '@stdlib/math/base/special/gamma';
import riemannZeta from '@stdlib/math/base/special/riemann-zeta';
import sici from '@stdlib/math/base/special/sici';
import spence from '@stdlib/math/base/special/spence';
import trigamma from '@stdlib/math/base/special/trigamma';

import {
  besselj as besseljInteger,
  bessely as besselyInteger,
  besseli as besseliInteger,
  besselk as besselkInteger,
  besseljzero,
  besseljprimezero,
  besselyzero,
  besselyprimezero,
  sphericalbesselj,
  sphericalbessely,
  sphericalbesseli,
  sphericalbesselk,
} from './bessel.js';
import { legendrep } from './legendre.js';

import eulerGamma from '@stdlib/constants/float64/eulergamma';
import { LAMBERTW_COMPLEX, LAMBERTW_FUNCTIONS, LAMBERTW_SHADERS } from './lambertw.js';

import { createAaaOperations } from './aaa.js';
import { AIRY_FUNCTIONS, AIRY_SHADERS, AIRY_COMPLEX_SIGNATURES } from './airy.js';

type UnaryFunction = (x: number) => number;
type BinaryFunction = (x: number, y: number) => number;
type VariadicFunction = (...args: number[]) => number;

// sn, cn, dn and am from ticket 1102's kernel, not stdlib's `ellipj`,
// whose series near m = 1 is wrong for u < −K (tickets 1141, 1143).
const { sn, cn, dn, am } = JACOBI_REAL_CPU;

// `sici(x)` returns `[si(x), ci(x)]`; `sici.assign` writes them into an
// array instead, so a sampling loop allocates nothing (ticket 0446).
interface SiciTyped {
  assign: (x: number, out: Float64Array, stride: number, offset: number) => Float64Array;
}
const siciTyped = sici as unknown as SiciTyped;
const siciOut = new Float64Array(2);
const si: UnaryFunction = x => siciTyped.assign(x, siciOut, 1, 0)[0];
// Ci(x) for x < 0 is Ci(|x|) + iπ, non-real; stdlib returns its real part,
// so the real path gives NaN there instead (D21, `EXTENDED_DOMAINS.ci`).
const ci: UnaryFunction = x => (x < 0 ? NaN : siciTyped.assign(x, siciOut, 1, 0)[1]);

interface LibraryConstant {
  name: string;
  fullName: string;
  documentation: string;
  value: number;
  url?: string;
}

interface LibraryFunction {
  name: string;
  fullName: string;
  documentation: string;
  arity: number | [number, number];
  func: UnaryFunction | BinaryFunction | VariadicFunction;
  url?: string;
}

function stdlibSpecMathDocUrl(name: string): string {
  return `https://stdlib.io/docs/api/latest/@stdlib/math/base/special/${name}`;
}

function stdlibFloat64ConstantUrl(name: string): string {
  return `https://stdlib.io/docs/api/latest/@stdlib/constants/float64/${name}`;
}

const functions: Record<string, LibraryFunction> = {
  am: {
    name: 'am',
    fullName: 'Jacobi amplitude function',
    documentation: 'Compute the Jacobi amplitude function.',
    arity: 2,
    func: am,
    url: stdlibSpecMathDocUrl('ellipj'),
  },
  besselj0: {
    name: 'besselj0',
    fullName: 'Bessel function of the first kind (order 0)',
    documentation: 'Compute the Bessel function of the first kind of order 0.',
    arity: 1,
    func: besselj0 as UnaryFunction,
    url: stdlibSpecMathDocUrl('besselj0'),
  },
  besselj1: {
    name: 'besselj1',
    fullName: 'Bessel function of the first kind (order 1)',
    documentation: 'Compute the Bessel function of the first kind of order 1.',
    arity: 1,
    func: besselj1 as UnaryFunction,
    url: stdlibSpecMathDocUrl('besselj1'),
  },
  bessely0: {
    name: 'bessely0',
    fullName: 'Bessel function of the second kind (order 0)',
    documentation: 'Compute the Bessel function of the second kind of order 0.',
    arity: 1,
    func: bessely0 as UnaryFunction,
    url: stdlibSpecMathDocUrl('bessely0'),
  },
  bessely1: {
    name: 'bessely1',
    fullName: 'Bessel function of the second kind (order 1)',
    documentation: 'Compute the Bessel function of the second kind of order 1.',
    arity: 1,
    func: bessely1 as UnaryFunction,
    url: stdlibSpecMathDocUrl('bessely1'),
  },
  // The integer-order Bessel family (ticket 1101, `./bessel.ts`).
  besselj: {
    name: 'besselj',
    fullName: 'Bessel function of the first kind',
    documentation:
      'Compute the Bessel function of the first kind J_n(x) of integer order n. A non-integer order is NaN.',
    arity: 2,
    func: besseljInteger,
    url: 'https://dlmf.nist.gov/10.2',
  },
  bessely: {
    name: 'bessely',
    fullName: 'Bessel function of the second kind',
    documentation:
      'Compute the Bessel (Neumann) function of the second kind Y_n(x) of integer order n; −∞ at 0, not real for x < 0.',
    arity: 2,
    func: besselyInteger,
    url: 'https://dlmf.nist.gov/10.2',
  },
  besseli: {
    name: 'besseli',
    fullName: 'Modified Bessel function of the first kind',
    documentation:
      'Compute the modified Bessel function of the first kind I_n(x) of integer order n.',
    arity: 2,
    func: besseliInteger,
    url: 'https://dlmf.nist.gov/10.25',
  },
  besselk: {
    name: 'besselk',
    fullName: 'Modified Bessel function of the second kind',
    documentation:
      'Compute the modified Bessel function of the second kind K_n(x) of integer order n; +∞ at 0, not real for x < 0.',
    arity: 2,
    func: besselkInteger,
    url: 'https://dlmf.nist.gov/10.25',
  },
  besseljzero: {
    name: 'besseljzero',
    fullName: 'Zeros of the Bessel function J_n',
    documentation:
      'The k-th positive zero j_{n,k} of J_n, for integers n ≥ 0 and k ≥ 1 (NaN otherwise): the frequency of the (n, k) mode of a clamped circular drum of radius 1. CPU only: a call whose arguments are sliders is computed once per change, not per pixel.',
    arity: 2,
    func: besseljzero,
    url: 'https://dlmf.nist.gov/10.21',
  },
  besseljprimezero: {
    name: 'besseljprimezero',
    fullName: 'Zeros of the derivative of J_n',
    documentation:
      'The k-th zero of J_n′, for integers n ≥ 0 and k ≥ 1 (NaN otherwise): the frequency of the (n, k) mode of a disc whose edge is free, such as the water in a round cup. J₀′ is 0 at 0, counted as its first zero. CPU only: a call whose arguments are sliders is computed once per change, not per pixel.',
    arity: 2,
    func: besseljprimezero,
    url: 'https://dlmf.nist.gov/10.21',
  },
  besselyzero: {
    name: 'besselyzero',
    fullName: 'Zeros of the Bessel function Y_n',
    documentation:
      'The k-th positive zero y_{n,k} of Y_n, for integers n ≥ 0 and k ≥ 1 (NaN otherwise). CPU only: a call whose arguments are sliders is computed once per change, not per pixel.',
    arity: 2,
    func: besselyzero,
    url: 'https://dlmf.nist.gov/10.21',
  },
  besselyprimezero: {
    name: 'besselyprimezero',
    fullName: 'Zeros of the derivative of Y_n',
    documentation:
      'The k-th positive zero of Y_n′, for integers n ≥ 0 and k ≥ 1 (NaN otherwise). CPU only: a call whose arguments are sliders is computed once per change, not per pixel.',
    arity: 2,
    func: besselyprimezero,
    url: 'https://dlmf.nist.gov/10.21',
  },
  // The spherical Bessel functions (ticket 1105, `./numerics/spherical-bessel.ts`).
  sphericalbesselj: {
    name: 'sphericalbesselj',
    fullName: 'Spherical Bessel function of the first kind',
    documentation:
      'Compute the spherical Bessel function j_n(x) = √(π/2x) J_{n+½}(x) of integer order n ≥ 0 (NaN for any other order): the radial part of a standing spherical wave, regular at the origin. j₀(x) = sin x / x, which is sinc(x/π): stdlib’s sinc is the normalized one.',
    arity: 2,
    func: sphericalbesselj,
    url: 'https://dlmf.nist.gov/10.47',
  },
  sphericalbessely: {
    name: 'sphericalbessely',
    fullName: 'Spherical Bessel function of the second kind',
    documentation:
      'Compute the spherical Bessel function of the second kind y_n(x) = √(π/2x) Y_{n+½}(x) of integer order n ≥ 0; y₀(x) = −cos x / x. Real for every x ≠ 0, −∞ at 0.',
    arity: 2,
    func: sphericalbessely,
    url: 'https://dlmf.nist.gov/10.47',
  },
  sphericalbesseli: {
    name: 'sphericalbesseli',
    fullName: 'Modified spherical Bessel function of the first kind',
    documentation:
      'Compute the modified spherical Bessel function i_n(x) = √(π/2x) I_{n+½}(x) of integer order n ≥ 0; i₀(x) = sinh x / x.',
    arity: 2,
    func: sphericalbesseli,
    url: 'https://dlmf.nist.gov/10.47',
  },
  sphericalbesselk: {
    name: 'sphericalbesselk',
    fullName: 'Modified spherical Bessel function of the second kind',
    documentation:
      'Compute the modified spherical Bessel function k_n(x) = √(π/2x) K_{n+½}(x) of integer order n ≥ 0 (SciPy’s normalization: k₀(x) = (π/2) e^(−x)/x). Real for every x ≠ 0, +∞ at 0.',
    arity: 2,
    func: sphericalbesselk,
    url: 'https://dlmf.nist.gov/10.47',
  },
  beta: {
    name: 'beta',
    fullName: 'Beta function',
    documentation:
      'Compute the beta function B(a, b) = Γ(a) Γ(b) / Γ(a + b) for two real numbers. For complex a or b, exp(ln Γ(a) + ln Γ(b) − ln Γ(a + b)).',
    arity: 2,
    func: beta as BinaryFunction,
    url: stdlibSpecMathDocUrl('beta'),
  },
  ci: {
    name: 'ci',
    fullName: 'Cosine integral',
    documentation: 'Compute the cosine integral of a number.',
    arity: 1,
    func: ci as UnaryFunction,
    url: stdlibSpecMathDocUrl('sici'),
  },
  cn: {
    name: 'cn',
    fullName: 'Jacobi elliptic function cn',
    documentation: 'Compute the Jacobi elliptic function cn.',
    arity: 2,
    func: cn,
    url: stdlibSpecMathDocUrl('ellipj'),
  },
  digamma: {
    name: 'digamma',
    fullName: 'Digamma function',
    documentation:
      'Compute the digamma function (the logarithmic derivative of the gamma function). ψ(z) for complex z: recurrence to |z| ≥ 10 and the asymptotic series on Re z ≥ ½, reflection below. Poles at 0, −1, −2, ….',
    arity: 1,
    func: digamma as UnaryFunction,
    url: stdlibSpecMathDocUrl('digamma'),
  },
  dirichletEta: {
    name: 'dirichletEta',
    fullName: 'Dirichlet eta function',
    documentation:
      'Compute the Dirichlet eta function η(s) = 1 − 2^−s + 3^−s − … for a real number. For complex s, (1 − 2^(1−s)) ζ(s), entire: η(1) = ln 2, up to 1000 above and below the real axis.',
    arity: 1,
    func: dirichletEta as UnaryFunction,
    url: stdlibSpecMathDocUrl('dirichlet-eta'),
  },
  dn: {
    name: 'dn',
    fullName: 'Jacobi elliptic function dn',
    documentation: 'Compute the Jacobi elliptic function dn.',
    arity: 2,
    func: dn,
    url: stdlibSpecMathDocUrl('ellipj'),
  },
  ellipk: {
    name: 'ellipk',
    fullName: 'Complete elliptic integral of the first kind',
    documentation: 'Compute the complete elliptic integral of the first kind.',
    arity: 1,
    func: ellipk as UnaryFunction,
    url: stdlibSpecMathDocUrl('ellipk'),
  },
  ellipe: {
    name: 'ellipe',
    fullName: 'Complete elliptic integral of the second kind',
    documentation: 'Compute the complete elliptic integral of the second kind.',
    arity: 1,
    func: ellipe as UnaryFunction,
    url: stdlibSpecMathDocUrl('ellipe'),
  },
  erf: {
    name: 'erf',
    fullName: 'Error function',
    documentation: 'Compute the error function of a number.',
    arity: 1,
    func: erf as UnaryFunction,
    url: stdlibSpecMathDocUrl('erf'),
  },
  erfc: {
    name: 'erfc',
    fullName: 'Complementary error function',
    documentation: 'Compute the complementary error function of a number.',
    arity: 1,
    func: erfc as UnaryFunction,
    url: stdlibSpecMathDocUrl('erfc'),
  },
  fresnelc: {
    name: 'fresnelc',
    fullName: 'Fresnel cosine integral',
    documentation: 'Compute the Fresnel cosine integral.',
    arity: 1,
    func: fresnelc as UnaryFunction,
    url: stdlibSpecMathDocUrl('fresnelc'),
  },
  fresnels: {
    name: 'fresnels',
    fullName: 'Fresnel sine integral',
    documentation: 'Compute the Fresnel sine integral.',
    arity: 1,
    func: fresnels as UnaryFunction,
    url: stdlibSpecMathDocUrl('fresnels'),
  },
  gamma: {
    name: 'gamma',
    fullName: 'Gamma function',
    documentation: 'Compute the gamma function.',
    arity: 1,
    func: gamma as UnaryFunction,
    url: stdlibSpecMathDocUrl('gamma'),
  },
  // Legendre polynomials (ticket 1111, `./numerics/legendre.ts`).
  legendrep: {
    name: 'legendrep',
    fullName: 'Legendre polynomial',
    documentation:
      'Compute the Legendre polynomial P_l(x) of integer degree l ≥ 0 (NaN for any other degree) by Bonnet’s recurrence: P₀ = 1, P₁ = x, P₂ = (3x² − 1)/2, …; |P_l(x)| ≤ 1 on [−1, 1]. P_l(cos θ) is the angular part of an axially symmetric wave or potential.',
    arity: 2,
    func: legendrep,
    url: 'https://dlmf.nist.gov/18.3',
  },
  riemannZeta: {
    name: 'riemannZeta',
    fullName: 'Riemann zeta function',
    documentation:
      'Compute the Riemann zeta function. 1 + 2^−s + 3^−s + … for s > 1, continued to every s but the pole at s = 1. For complex s, up to 1000 above and below the real axis.',
    arity: 1,
    func: riemannZeta as BinaryFunction,
    url: stdlibSpecMathDocUrl('riemann-zeta'),
  },
  si: {
    name: 'si',
    fullName: 'Sine integral',
    documentation: 'Compute the sine integral of a number.',
    arity: 1,
    func: si as UnaryFunction,
    url: stdlibSpecMathDocUrl('sici'),
  },
  sn: {
    name: 'sn',
    fullName: 'Jacobi elliptic function sn',
    documentation: 'Compute the Jacobi elliptic function sn.',
    arity: 2,
    func: sn,
    url: stdlibSpecMathDocUrl('ellipj'),
  },
  spence: {
    name: 'spence',
    fullName: "Spence's function",
    documentation: "Compute Spence's function (the dilogarithm).",
    arity: 1,
    func: spence as UnaryFunction,
    url: stdlibSpecMathDocUrl('spence'),
  },
  trigamma: {
    name: 'trigamma',
    fullName: 'Trigamma function',
    documentation:
      'Compute the trigamma function (the derivative of the digamma function). ψ₁(z) for complex z: recurrence and the asymptotic series on Re z ≥ ½, reflection below. Double poles at 0, −1, −2, ….',
    arity: 1,
    func: trigamma as UnaryFunction,
    url: stdlibSpecMathDocUrl('trigamma'),
  },
  // Airy Ai, Ai′, Bi, Bi′ (ticket 1103): this library's own, `./airy.ts`.
  ...AIRY_FUNCTIONS,
  // Lambert W, this package's own kernels (ticket 1104, `./lambertw.ts`).
  ...LAMBERTW_FUNCTIONS,
  // erfi and Dawson's F from the Faddeeva kernel (ticket 1130, `./complex-erf.ts`).
  ...ERF_FUNCTIONS,
};

const constants: Record<string, LibraryConstant> = {
  eulerGamma: {
    name: 'eulerGamma',
    fullName: 'Euler-Mascheroni constant',
    documentation: 'The Euler-Mascheroni constant (γ).',
    value: eulerGamma,
    url: stdlibFloat64ConstantUrl('euler-gamma'),
  },
};

export { functions, constants };

// ─────────────────────────────────────────────────────────────────
// OperationRegistry adapter
//
// Converts the flat-dict `functions` + `constants` exports into the
// `MultiTargetOperation[]` shape that `@versiera/core`'s
// `OperationRegistry` consumes, like `packages/mathlib/src/builtin-real.ts`.
//
// The stdlib functions are real-valued (real → real, real,real → real),
// plus complex `gamma` and `riemannZeta` (`./complex.ts`, ticket 0297)
// and `sn`, `cn`, `dn` of a complex argument (`./jacobi.ts`, ticket 1102).
// Every signature has a `js-runtime` target. Those listed in
// `EXTENDED_SHADERS` (`./shaders.ts`) also have a `wgsl` target
// and draw on the GPU; the rest are CPU-only.
//
// LaTeX emits come from `./latex.ts` (ticket 0320); a function without
// one prints as `\operatorname{name}(…)`.
// ─────────────────────────────────────────────────────────────────

import type {
  MultiTargetOperation,
  FunctionLimit,
  MultiTargetLibrary,
  OperationSignature,
  LibraryConstant as RegistryConstant,
  ShaderImpl,
} from '@versiera/mathlib';
import { withDerivatives } from '@versiera/mathlib';
import { EXTENDED_SHADERS } from './shaders.js';
import { COMPLEX_SIGNATURES } from './complex.js';
import {
  ERF_COMPLEX_SIGNATURES,
  ERF_FUNCTIONS,
  ERF_REAL_SHADERS,
  FADDEEVA_FUNCTION,
} from './complex-erf.js';
import { GAMMA_COMPLEX, GAMMA_REAL_SHADERS } from './gamma-family.js';
import { EXTENDED_LATEX, EXTENDED_PARAMS } from './latex.js';
import { EXTENDED_DOMAINS, EXTENDED_RANGES } from './domains.js';
import {
  BESSEL_COMPLEX_SIGNATURES,
  BESSEL_COMPLEX_ONLY,
  BESSEL_REAL_WGSL,
  ORDER_LIMITS,
  orderLimit,
} from './bessel.js';
import { LEGENDRE_REAL_WGSL } from './legendre.js';

/** A complex signature from `./complex.ts`, `./jacobi.ts` or another family's adapter; `argTypes` defaults to `['complex']`. */
interface ComplexSignature {
  argTypes?: string[];
  evaluate: (...args: never[]) => unknown;
  wgsl: ShaderImpl;
  documentation: string;
  limit?: FunctionLimit;
}

function fixedArity(arity: number | [number, number]): number | null {
  if (typeof arity === 'number') return arity;
  // [N, N] is fixed-N; everything else (e.g. [0, Infinity]) is variadic
  // and not yet supported by the registry's signature shape.
  if (arity[0] === arity[1]) return arity[0];
  return null;
}

/**
 * Build the list of `MultiTargetOperation` entries for the library's
 * functions. Only fixed-arity unary and binary functions are emitted;
 * variadic functions (e.g. `max(...args)`) are skipped — the registry's
 * signature shape doesn't yet represent variadic dispatch.
 *
 * Each operation is registered with a real-typed signature. `gamma`
 * and `riemannZeta` also get a complex one (`./complex.ts`, ticket
 * 0297). Promotion to complex of the others (e.g. calling `besselj0` on
 * a complex input) is rejected by the registry.
 */
export function createExtendedOperations(): MultiTargetOperation[] {
  const operations: MultiTargetOperation[] = [];

  for (const fn of Object.values(functions)) {
    const argCount = fixedArity(fn.arity);
    if (argCount === null) continue;
    if (argCount !== 1 && argCount !== 2) continue;

    const argTypes = Array.from({ length: argCount }, () => 'real');
    const wgsl = realShader(fn.name);
    const sig: OperationSignature = {
      argTypes,
      returnType: 'real',
      // Real domain (ADR D30 §1, ticket 0209); absent means total on ℝ.
      ...(EXTENDED_DOMAINS[fn.name] ? { realDomain: EXTENDED_DOMAINS[fn.name] } : {}),
      ...(ORDER_LIMITS[fn.name] ? { limit: ORDER_LIMITS[fn.name] } : {}),
      targets: {
        'js-runtime': {
          evaluate: fn.func as (...args: unknown[]) => unknown,
          ...(EXTENDED_RANGES[fn.name] ? { constraintRule: EXTENDED_RANGES[fn.name] } : {}),
        },
        ...(wgsl ? { wgsl } : {}),
        ...(EXTENDED_LATEX[fn.name] ? { latex: EXTENDED_LATEX[fn.name] } : {}),
      },
    };

    // Complex signatures beside the real one (ticket 0297): the same
    // name, a different `argTypes`, so the real call is unchanged (D12).
    // The erf family over ℂ: `./complex-erf.ts`, ticket 1100; Airy: `./airy.ts`, ticket 1103;
    // Jacobi sn, cn, dn (ticket 1102) take (complex, real); Lambert W: `./lambertw.ts`, ticket 1104.
    const cx: ComplexSignature | undefined =
      COMPLEX_SIGNATURES[fn.name] ??
      ERF_COMPLEX_SIGNATURES[fn.name] ??
      AIRY_COMPLEX_SIGNATURES[fn.name] ??
      JACOBI_SIGNATURES[fn.name] ??
      LAMBERTW_COMPLEX[fn.name];
    const signatures: OperationSignature[] = [sig];
    if (cx) {
      signatures.push({
        argTypes: cx.argTypes ?? ['complex'],
        returnType: 'complex',
        ...(cx.limit ? { limit: cx.limit } : {}),
        targets: {
          'js-runtime': { evaluate: cx.evaluate as (...args: unknown[]) => unknown },
          wgsl: cx.wgsl,
          ...(EXTENDED_LATEX[fn.name] ? { latex: EXTENDED_LATEX[fn.name] } : {}),
        },
      });
    }
    // Ticket 1099: complex ψ, ψ₁, B and η (`./gamma-family.ts`).
    if (GAMMA_COMPLEX[fn.name]) signatures.push(GAMMA_COMPLEX[fn.name]);

    // An integer order and a complex argument (ticket 1101).
    const bx = BESSEL_COMPLEX_SIGNATURES[fn.name];
    if (bx) {
      signatures.push({
        argTypes: ['real', 'complex'],
        returnType: 'complex',
        limit: orderLimit(fn.name),
        targets: {
          'js-runtime': { evaluate: bx.evaluate as (...args: unknown[]) => unknown },
          wgsl: bx.wgsl,
          ...(EXTENDED_LATEX[fn.name] ? { latex: EXTENDED_LATEX[fn.name] } : {}),
        },
      });
    }

    const extra = cx?.documentation ?? bx?.documentation;
    operations.push({
      name: fn.name,
      fullName: fn.fullName,
      documentation: extra ? `${fn.documentation} ${extra}` : fn.documentation,
      url: fn.url,
      ...(EXTENDED_PARAMS[fn.name] ? { params: EXTENDED_PARAMS[fn.name] } : {}),
      signatures,
    });
  }

  // The Faddeeva function (ticket 1100) has a complex signature only: w
  // is complex on the real axis too, so a real argument is promoted.
  operations.push({
    name: FADDEEVA_FUNCTION.name,
    fullName: FADDEEVA_FUNCTION.fullName,
    documentation: FADDEEVA_FUNCTION.documentation,
    url: FADDEEVA_FUNCTION.url,
    signatures: [
      {
        argTypes: ['complex'],
        returnType: 'complex',
        targets: {
          'js-runtime': { evaluate: FADDEEVA_FUNCTION.signature.evaluate },
          wgsl: FADDEEVA_FUNCTION.signature.wgsl,
          latex: EXTENDED_LATEX.faddeeva,
        },
      },
    ],
  });
  // Complex-valued only, with no real signature: a real argument
  // promotes (ticket 1101).
  for (const op of BESSEL_COMPLEX_ONLY) {
    operations.push({
      name: op.name,
      fullName: op.fullName,
      documentation: op.documentation,
      url: op.url,
      ...(EXTENDED_PARAMS[op.name] ? { params: EXTENDED_PARAMS[op.name] } : {}),
      signatures: [
        {
          argTypes: ['real', 'complex'],
          returnType: 'complex',
          limit: orderLimit(op.name),
          targets: {
            'js-runtime': { evaluate: op.evaluate as (...args: unknown[]) => unknown },
            wgsl: op.wgsl,
            ...(EXTENDED_LATEX[op.name] ? { latex: EXTENDED_LATEX[op.name] } : {}),
          },
        },
      ],
    });
  }

  // `zeros` and `poles` by AAA rational approximation (ticket 2568).
  operations.push(...createAaaOperations());

  return withDerivatives(operations, EXTENDED_DERIVATIVES);
}

/**
 * Map the rich `constants` Record into the registry's `LibraryConstant`
 * shape. The metadata (fullName, documentation, url) survives intact —
 * the registry's type is a structural superset of stdlib's local one.
 */
export function createExtendedConstants(): RegistryConstant[] {
  return Object.values(constants).map(c => ({
    name: c.name,
    value: c.value,
    fullName: c.fullName,
    documentation: c.documentation,
    url: c.url,
  }));
}

/** Every map of a real function's WGSL. A name is in one of them. */
const REAL_SHADERS: readonly Record<string, ShaderImpl>[] = [
  EXTENDED_SHADERS,
  AIRY_SHADERS,
  ERF_REAL_SHADERS,
  JACOBI_REAL_SHADERS,
  LAMBERTW_SHADERS,
  BESSEL_REAL_WGSL,
  LEGENDRE_REAL_WGSL,
  GAMMA_REAL_SHADERS,
];

/** A real function's WGSL, undefined for one that runs on the CPU only. */
const realShader = (name: string): ShaderImpl | undefined =>
  REAL_SHADERS.find(shaders => Object.hasOwn(shaders, name))?.[name];

/**
 * The extended library, as a `MultiTargetLibrary` for
 * `createMath({ libraries: [...] })`, `Plot.create(el, { libraries: [...] })`
 * or `OperationRegistry.registerLibrary(...)`.
 *
 * It holds special functions only (D69 P2): a core function (`sin`,
 * `sec`, `gcd`, …) is built in, and the registry rejects a second
 * signature of one (ADR D12, ticket 0124).
 */
export function createExtendedLibrary(): MultiTargetLibrary {
  return {
    name: 'extended',
    version: '1.0.0',
    priority: 100,
    operations: createExtendedOperations(),
    constants: createExtendedConstants(),
  };
}
