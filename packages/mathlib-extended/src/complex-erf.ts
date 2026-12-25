/**
 * Registers the Faddeeva family (ticket 1100) with Versiera: the kernels
 * are `./numerics/faddeeva.ts`; this file only wires them into
 * signatures, as complex Γ and ζ are wired (`./complex.ts`, ticket 0297).
 *
 * - `erf`, `erfc`, `fresnelc`, `fresnels` gain `(name, ['complex'])`
 *   beside stdlib's real signature, which stays as it was on the CPU
 *   (stdlib's Cephes-derived kernels): a real call never takes the
 *   complex path.
 * - The real `fresnelc`, `fresnels` gain WGSL: the real kernel
 *   `faddeeva_fresnel_real`, one w evaluation for both C and S.
 * - `faddeeva` is new and complex only: w is complex on the real axis
 *   too, so a real argument is promoted.
 * - `erfi` and `dawson` (ticket 1130) are new, real on ℝ: a real
 *   signature on the real kernels (`erfiReal`, `dawsonReal` and their
 *   WGSL, no complex arithmetic) and a complex one, `ERF_FUNCTIONS`
 *   and the two maps above.
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import {
  type Pair,
  WGSL,
  WGSL_DEPS,
  WGSL_ENTRY,
  dawson,
  dawsonReal,
  erf,
  erfc,
  erfi,
  erfiReal,
  faddeeva,
  fresnelC,
  fresnelS,
  wgslClosure,
} from './numerics/faddeeva.js';

interface RuntimeComplex {
  re: number;
  im: number;
}

/** A complex kernel on pairs as a `js-runtime` evaluate on Versiera's complex values. */
function lift(f: (z: Pair) => Pair): (z: unknown) => RuntimeComplex {
  return z => {
    const [re, im] = f(
      typeof z === 'number' ? [z, 0] : [(z as RuntimeComplex).re, (z as RuntimeComplex).im]
    );
    return { re, im };
  };
}

/** A WGSL call `code(arg)` of `entry`, declaring its helpers. */
function wgslCall(entry: string, code: (arg: string) => string): ShaderImpl {
  const helpers: Record<string, string> = {};
  const helperDependencies: Record<string, string[]> = {};
  for (const h of wgslClosure(entry)) {
    helpers[h] = WGSL[h];
    if (WGSL_DEPS[h]) helperDependencies[h] = WGSL_DEPS[h];
  }
  // `{ code }`, not a bare string: ticket 0288.
  return {
    codegen: (arg: string): CodeGenResult => ({ code: code(arg) }),
    helpers,
    helperDependencies,
  };
}

const call = (entry: string): ShaderImpl => wgslCall(entry, z => `${entry}(${z})`);

interface ComplexSignature {
  evaluate: (z: unknown) => RuntimeComplex;
  wgsl: ShaderImpl;
  documentation: string;
}

/** The `(name, ['complex'])` signatures beside stdlib's real ones, by name. */
export const ERF_COMPLEX_SIGNATURES: Record<string, ComplexSignature> = {
  erf: {
    evaluate: lift(erf),
    wgsl: call(WGSL_ENTRY.erf),
    documentation: 'erf(z) for complex z, through the Faddeeva function: 1 − e^(−z²) w(iz).',
  },
  erfc: {
    evaluate: lift(erfc),
    wgsl: call(WGSL_ENTRY.erfc),
    documentation: 'erfc(z) for complex z, through the Faddeeva function: e^(−z²) w(iz).',
  },
  fresnelc: {
    evaluate: lift(fresnelC),
    wgsl: call(WGSL_ENTRY.fresnelC),
    documentation: 'C(z) for complex z, from erf on the two diagonals (1 ± i) z.',
  },
  fresnels: {
    evaluate: lift(fresnelS),
    wgsl: call(WGSL_ENTRY.fresnelS),
    documentation: 'S(z) for complex z, from erf on the two diagonals (1 ± i) z.',
  },
  erfi: {
    evaluate: lift(erfi),
    wgsl: call(WGSL_ENTRY.erfi),
    documentation: 'erfi(z) for complex z: −i erf(iz).',
  },
  dawson: {
    evaluate: lift(dawson),
    wgsl: call(WGSL_ENTRY.dawson),
    documentation:
      'F(z) for complex z, through the Faddeeva function: (√π/2) i (exp(−z²) − w(z)), odd, with the Maclaurin series inside |z| < 1.',
  },
};

/** WGSL for the real signatures of `fresnelc`, `fresnels`, `erfi` and `dawson`: the real kernels. */
export const ERF_REAL_SHADERS: Record<string, ShaderImpl> = {
  fresnelc: wgslCall(WGSL_ENTRY.fresnelReal, x => `${WGSL_ENTRY.fresnelReal}(${x}).x`),
  fresnels: wgslCall(WGSL_ENTRY.fresnelReal, x => `${WGSL_ENTRY.fresnelReal}(${x}).y`),
  erfi: call(WGSL_ENTRY.erfiReal),
  dawson: call(WGSL_ENTRY.dawsonReal),
};

/**
 * `erfi` and `dawson` (ticket 1130), which stdlib lacks, in the shape of
 * `main.ts`'s `functions` table: the real CPU kernels. Their complex
 * signatures and real WGSL are in the two maps above.
 */
export const ERF_FUNCTIONS = {
  erfi: {
    name: 'erfi',
    fullName: 'Imaginary error function',
    documentation:
      'Compute the imaginary error function erfi(x) = −i erf(ix) = (2/√π) ∫₀ˣ exp(t²) dt, real on ℝ and growing like exp(x²)/(x√π): (2/√π) exp(x²) F(x), F Dawson’s function.',
    arity: 1,
    func: erfiReal,
    url: 'https://dlmf.nist.gov/7.2#i',
  },
  dawson: {
    name: 'dawson',
    fullName: 'Dawson function',
    documentation:
      'Compute Dawson’s integral F(x) = exp(−x²) ∫₀ˣ exp(t²) dt = (√π/2) exp(−x²) erfi(x), odd, largest at x ≈ 0.924 (F = 0.541), and ~ 1/(2x) far out; the Hilbert transform of a Gaussian, and up to scale the real part of the plasma dispersion function. On ℝ, Weideman’s approximation to Im w(x) as a real sine series, with the Maclaurin series near 0 and the asymptotic series far out.',
    arity: 1,
    func: dawsonReal,
    url: 'https://dlmf.nist.gov/7.2#ii',
  },
};

/** `faddeeva`, which has only a complex signature. */
export const FADDEEVA_FUNCTION = {
  name: 'faddeeva',
  fullName: 'Faddeeva function',
  documentation:
    'The Faddeeva function w(z) = exp(−z²) erfc(−iz), the scaled complex complementary error function: Weideman’s rational approximation in the upper half plane, w(z) = 2 exp(−z²) − w(−z) below. Re w(x + iy) for y > 0 is the Voigt line profile; i√π w(z) is the plasma dispersion function.',
  url: 'https://dlmf.nist.gov/7.2#ii',
  signature: {
    evaluate: lift(faddeeva),
    wgsl: call(WGSL_ENTRY.faddeeva),
  },
};
