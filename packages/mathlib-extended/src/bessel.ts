/**
 * Registration of the integer-order Bessel family (ticket 1101) and the
 * spherical Bessel functions (ticket 1105): the kernels live in
 * `./numerics/bessel.ts` and `./numerics/spherical-bessel.ts`, which know
 * nothing of Versiera; this adapter turns them into signatures, WGSL emits
 * and reference metadata for `./main.ts`.
 *
 * - `besselj`, `bessely`, `besseli`, `besselk` and `sphericalbesselj`,
 *   `sphericalbessely`, `sphericalbesseli`, `sphericalbesselk`:
 *   `(real, real) → real` on the real kernels (CPU and GPU), and
 *   `(real, complex) → complex`.
 * - `hankel1`, `hankel2`, `sphericalhankel1`, `sphericalhankel2`:
 *   complex-valued, `(real, complex) → complex` only; a real argument
 *   promotes.
 */

import type { CodeGenResult, FunctionLimit, ShaderImpl } from '@versiera/mathlib';
import {
  BESSEL_WGSL,
  MILLER_MAX,
  type Complex,
  type WgslHelper,
  complexBesselI,
  complexBesselJ,
  complexBesselK,
  complexBesselY,
  complexHankel1,
  complexHankel2,
} from './numerics/bessel.js';
import {
  SPHERICAL_BESSEL_WGSL,
  complexSphericalBesselI,
  complexSphericalBesselJ,
  complexSphericalBesselK,
  complexSphericalBesselY,
  complexSphericalHankel1,
  complexSphericalHankel2,
} from './numerics/spherical-bessel.js';
import { MAX_DEGREE } from './numerics/legendre.js';

export { besselj, bessely, besseli, besselk } from './numerics/bessel.js';
export { besseljzero, besseljprimezero, besselyzero, besselyprimezero } from './numerics/zeros.js';
export {
  sphericalbesselj,
  sphericalbessely,
  sphericalbesseli,
  sphericalbesselk,
} from './numerics/spherical-bessel.js';

/** Every WGSL entry point of both families, by function name. */
const WGSL: Record<string, { real?: WgslHelper; complex: WgslHelper }> = {
  ...BESSEL_WGSL,
  ...SPHERICAL_BESSEL_WGSL,
};

/** `helper` and everything it calls, dependencies first. */
function closure(helper: WgslHelper): WgslHelper[] {
  const out: WgslHelper[] = [];
  const visit = (h: WgslHelper): void => {
    if (out.includes(h)) return;
    for (const d of h.deps ?? []) visit(d);
    out.push(h);
  };
  visit(helper);
  return out;
}

/** A WGSL call to `helper`, declaring its closure. */
function wgslCall(helper: WgslHelper): ShaderImpl {
  const helpers: Record<string, string> = {};
  const helperDependencies: Record<string, string[]> = {};
  for (const h of closure(helper)) {
    helpers[h.name] = h.wgsl;
    if (h.deps?.length) helperDependencies[h.name] = h.deps.map(d => d.name);
  }
  // `{ code }`, not a bare string: ticket 0288.
  return {
    codegen: (...args: string[]): CodeGenResult => ({
      code: `${helper.name}(${args.join(', ')})`,
    }),
    helpers,
    helperDependencies,
  };
}

/**
 * The limit of `name`, whose first argument is an order or degree its loops
 * run to, on the CPU and at each pixel (ticket 2596). A fraction or an
 * infinite order has no value at all, so it is not beyond the limit.
 */
export function orderLimit(name: string, max = MILLER_MAX, what = 'orders'): FunctionLimit {
  return {
    beyond: n => Number.isInteger(n) && Math.abs(n as number) > max,
    detail: `\`${name}\` is computed for ${what} up to ${max}`,
  };
}

/** The limits of the real signatures, by name. */
export const ORDER_LIMITS: Record<string, FunctionLimit> = {
  ...Object.fromEntries(
    Object.entries(WGSL)
      .filter(([, w]) => w.real)
      .map(([name]) => [name, orderLimit(name)])
  ),
  legendrep: orderLimit('legendrep', MAX_DEGREE, 'degrees'),
};

function asComplex(v: unknown): Complex {
  return typeof v === 'number' ? { re: v, im: 0 } : (v as Complex);
}

/** An order plus a complex argument: `(name, ['real', 'complex'])`. */
export interface OrderComplexSignature {
  evaluate: (n: unknown, z: unknown) => Complex;
  wgsl: ShaderImpl;
  documentation: string;
}

function complexSignature(
  name: string,
  f: (n: number, z: Complex) => Complex,
  documentation: string
): OrderComplexSignature {
  return {
    evaluate: (n, z) => f(n as number, asComplex(z)),
    wgsl: wgslCall(WGSL[name].complex),
    documentation,
  };
}

/** The complex signatures beside the real ones, by name. */
export const BESSEL_COMPLEX_SIGNATURES: Record<string, OrderComplexSignature> = {
  besselj: complexSignature(
    'besselj',
    complexBesselJ,
    'For complex z, Miller’s backward recurrence (the power series for |z| ≤ 1).'
  ),
  bessely: complexSignature(
    'bessely',
    complexBesselY,
    'For complex z, from J_n and the Hankel function that decays in z’s half plane; the principal branch, cut along the negative real axis.'
  ),
  besseli: complexSignature('besseli', complexBesselI, 'For complex z, I_n(z) = i⁻ⁿ J_n(iz).'),
  besselk: complexSignature(
    'besselk',
    complexBesselK,
    'For complex z, Temme’s backward recurrence (the power series for |z| ≤ 2) on Re z ≥ 0, continued to Re z < 0; the principal branch.'
  ),
  sphericalbesselj: complexSignature(
    'sphericalbesselj',
    complexSphericalBesselJ,
    'For complex z too (entire), by Miller’s backward recurrence (the power series for |z| ≤ 1).'
  ),
  sphericalbessely: complexSignature(
    'sphericalbessely',
    complexSphericalBesselY,
    'For complex z too (single-valued, no branch cut), from j_n and the spherical Hankel function that decays in z’s half plane.'
  ),
  sphericalbesseli: complexSignature(
    'sphericalbesseli',
    complexSphericalBesselI,
    'For complex z too, i_n(z) = i⁻ⁿ j_n(iz).'
  ),
  sphericalbesselk: complexSignature(
    'sphericalbesselk',
    complexSphericalBesselK,
    'For complex z too (single-valued, no branch cut).'
  ),
};

/** The Hankel functions: complex-valued, so a complex signature only. */
export const BESSEL_COMPLEX_ONLY: Array<
  OrderComplexSignature & { name: string; fullName: string; url: string }
> = [
  {
    name: 'hankel1',
    fullName: 'Hankel function of the first kind',
    url: 'https://dlmf.nist.gov/10.2',
    ...complexSignature(
      'hankel1',
      complexHankel1,
      'Compute the Hankel function H_n⁽¹⁾(z) = J_n(z) + i Y_n(z) of integer order n, for real or complex z (the principal branch). With e^(−iωt) it is an outgoing cylindrical wave: √(2/πz) e^(i(z − nπ/2 − π/4)) for large |z|.'
    ),
  },
  {
    name: 'hankel2',
    fullName: 'Hankel function of the second kind',
    url: 'https://dlmf.nist.gov/10.2',
    ...complexSignature(
      'hankel2',
      complexHankel2,
      'Compute the Hankel function H_n⁽²⁾(z) = J_n(z) − i Y_n(z) of integer order n, for real or complex z (the principal branch): the incoming wave.'
    ),
  },
  {
    name: 'sphericalhankel1',
    fullName: 'Spherical Hankel function of the first kind',
    url: 'https://dlmf.nist.gov/10.47',
    ...complexSignature(
      'sphericalhankel1',
      complexSphericalHankel1,
      'Compute the spherical Hankel function h_n⁽¹⁾(z) = j_n(z) + i y_n(z) of integer order n ≥ 0, for real or complex z. With e^(−iωt) it is an outgoing spherical wave: h₀⁽¹⁾(z) = −i e^(iz)/z exactly, and every order goes like (−i)ⁿ⁺¹ e^(iz)/z far out.'
    ),
  },
  {
    name: 'sphericalhankel2',
    fullName: 'Spherical Hankel function of the second kind',
    url: 'https://dlmf.nist.gov/10.47',
    ...complexSignature(
      'sphericalhankel2',
      complexSphericalHankel2,
      'Compute the spherical Hankel function h_n⁽²⁾(z) = j_n(z) − i y_n(z) of integer order n ≥ 0, for real or complex z: the incoming spherical wave.'
    ),
  },
];

/** The real signatures' WGSL (`(name, ['real', 'real'])`), on the real kernels. */
export const BESSEL_REAL_WGSL: Record<string, ShaderImpl> = Object.fromEntries(
  Object.entries(WGSL)
    .filter(([, w]) => w.real)
    .map(([name, w]) => [name, wgslCall(w.real!)])
);
