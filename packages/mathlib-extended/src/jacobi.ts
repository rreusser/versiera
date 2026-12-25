/**
 * Registers the Jacobi kernels of `./numerics/jacobi.ts` (ticket 1102)
 * with the library: the WGSL of the real `(sn | cn | dn, ['real',
 * 'real'])` and the `(name, ['complex', 'real'])` signatures, both
 * targets. A real argument dispatches to the real signature, never to
 * the complex one with a zero imaginary part (D12).
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import type { Complex } from './complex.js';
import {
  JACOBI_WGSL,
  complexCn,
  complexDn,
  complexSn,
  jacobiAm,
  jacobiReal,
  type Pair,
  type WgslHelper,
} from './numerics/jacobi.js';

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

/** A WGSL call `helper(a, b)` then `suffix`, declaring the closure. */
function wgslCall(helper: WgslHelper, suffix = ''): ShaderImpl {
  const helpers: Record<string, string> = {};
  const helperDependencies: Record<string, string[]> = {};
  for (const h of closure(helper)) {
    helpers[h.name] = h.wgsl;
    if (h.deps?.length) helperDependencies[h.name] = h.deps.map(d => d.name);
  }
  return {
    codegen: (a: string, b: string): CodeGenResult => ({
      code: `${helper.name}(${a}, ${b})${suffix}`,
    }),
    helpers,
    helperDependencies,
  };
}

/**
 * The JS of the real signatures `(sn | cn | dn | am, ['real', 'real'])`,
 * every real m (tickets 1141, 1143: in place of stdlib's `ellipj`).
 */
export const JACOBI_REAL_CPU = {
  sn: (u: number, m: number): number => jacobiReal(u, m)[0],
  cn: (u: number, m: number): number => jacobiReal(u, m)[1],
  dn: (u: number, m: number): number => jacobiReal(u, m)[2],
  /** am(u | m), every real m (ticket 1143: in place of stdlib's `ellipj`). */
  am: jacobiAm,
};

/** The WGSL of the real signatures `(sn | cn | dn, ['real', 'real'])`. */
export const JACOBI_REAL_SHADERS: Record<string, ShaderImpl> = {
  sn: wgslCall(JACOBI_WGSL.realSnCn, '.x'),
  cn: wgslCall(JACOBI_WGSL.realSnCn, '.y'),
  dn: wgslCall(JACOBI_WGSL.realDn),
};

function asPair(v: unknown): Pair {
  if (typeof v === 'number') return [v, 0];
  const z = v as Complex;
  return [z.re, z.im];
}

function asComplex([re, im]: Pair): Complex {
  return { re, im };
}

const DOC_TAIL =
  'For complex z and any real m: the real functions by the descending Landen transformation (A&S 16.12), the complex argument by Jacobi’s imaginary transformation (A&S 16.21), and m outside [0, 1] by A&S 16.10 and 16.11.';

/** The `(name, ['complex', 'real'])` signatures the library adds, by name. */
export const JACOBI_SIGNATURES: Record<
  string,
  {
    argTypes: string[];
    evaluate: (z: unknown, m: unknown) => Complex;
    wgsl: ShaderImpl;
    documentation: string;
  }
> = {
  sn: {
    argTypes: ['complex', 'real'],
    evaluate: (z, m) => asComplex(complexSn(asPair(z), m as number)),
    wgsl: wgslCall(JACOBI_WGSL.sn),
    documentation: `${DOC_TAIL} For m in [0, 1], periods 4K and 2iK′.`,
  },
  cn: {
    argTypes: ['complex', 'real'],
    evaluate: (z, m) => asComplex(complexCn(asPair(z), m as number)),
    wgsl: wgslCall(JACOBI_WGSL.cn),
    documentation: `${DOC_TAIL} For m in [0, 1], periods 4K and 2K + 2iK′.`,
  },
  dn: {
    argTypes: ['complex', 'real'],
    evaluate: (z, m) => asComplex(complexDn(asPair(z), m as number)),
    wgsl: wgslCall(JACOBI_WGSL.dn),
    documentation: `${DOC_TAIL} For m in [0, 1], periods 2K and 4iK′.`,
  },
};
