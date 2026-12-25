/**
 * Lambert W in the extended library (ticket 1104): the adapter between the
 * standalone kernels in `./numerics/lambertw.ts` and the registry.
 *
 * Two functions, each with a real and a complex signature (D12):
 * `lambertW` (W₀, real on [−1/e, ∞)) and `lambertWm1` (W₋₁, real on
 * [−1/e, 0)). The real signature runs the real kernel, on the CPU and the
 * GPU; the complex one the complex kernel. `main.ts` merges these tables with stdlib's own.
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import {
  LAMBERTW_C0_WGSL,
  LAMBERTW_CM1_WGSL,
  LAMBERTW_W0_WGSL,
  LAMBERTW_WM1_WGSL,
  lambertW0,
  lambertWComplex,
  lambertWm1,
  wgslClosure,
  type WgslHelper,
} from './numerics/lambertw.js';
import type { Complex } from './complex.js';

const DLMF_URL = 'https://dlmf.nist.gov/4.13';

/** Entries for main.ts's `functions` table (the real signatures). */
export const LAMBERTW_FUNCTIONS = {
  lambertW: {
    name: 'lambertW',
    fullName: 'Lambert W function (principal branch)',
    documentation:
      'The principal branch W₀ of the Lambert W function: the solution w ≥ −1 of w e^w = x. Real for x ≥ −1/e.',
    arity: 1,
    func: lambertW0,
    url: DLMF_URL,
  },
  lambertWm1: {
    name: 'lambertWm1',
    fullName: 'Lambert W function (branch −1)',
    documentation:
      'The branch W₋₁ of the Lambert W function: the solution w ≤ −1 of w e^w = x. Real for −1/e ≤ x < 0, and −∞ at 0.',
    arity: 1,
    func: lambertWm1,
    url: DLMF_URL,
  },
};

function helperMaps(helper: WgslHelper): {
  wgsl: Record<string, string>;
  deps: Record<string, string[]>;
} {
  const wgsl: Record<string, string> = {};
  const deps: Record<string, string[]> = {};
  for (const h of wgslClosure(helper)) {
    wgsl[h.name] = h.wgsl;
    if (h.deps.length) deps[h.name] = h.deps.map(d => d.name);
  }
  return { wgsl, deps };
}

// `{ code }`, not a bare string: codegen collects a signature's helpers
// only for the object form (ticket 0288).
const call =
  (helper: WgslHelper) =>
  (x: string): CodeGenResult => ({ code: `${helper.name}(${x})` });

function shader(helper: WgslHelper): ShaderImpl {
  const { wgsl, deps } = helperMaps(helper);
  return { codegen: call(helper), helpers: wgsl, helperDependencies: deps };
}

/** Shader emits of the real signatures, by name. */
export const LAMBERTW_SHADERS: Record<string, ShaderImpl> = {
  lambertW: shader(LAMBERTW_W0_WGSL),
  lambertWm1: shader(LAMBERTW_WM1_WGSL),
};

function asPair(v: unknown): [number, number] {
  if (typeof v === 'number') return [v, 0];
  const z = v as Complex;
  return [z.re, z.im];
}

/** The `(name, ['complex'])` signatures, in the shape of `COMPLEX_SIGNATURES`. */
export const LAMBERTW_COMPLEX: Record<
  string,
  { evaluate: (z: unknown) => Complex; wgsl: ShaderImpl; documentation: string }
> = {
  lambertW: {
    evaluate: z => {
      const [re, im] = lambertWComplex(...asPair(z), 0);
      return { re, im };
    },
    wgsl: shader(LAMBERTW_C0_WGSL),
    documentation: 'For complex z, W₀(z) with its branch cut on (−∞, −1/e], continuous from above.',
  },
  lambertWm1: {
    evaluate: z => {
      const [re, im] = lambertWComplex(...asPair(z), -1);
      return { re, im };
    },
    wgsl: shader(LAMBERTW_CM1_WGSL),
    documentation: 'For complex z, W₋₁(z) with its branch cut on (−∞, 0), continuous from above.',
  },
};
