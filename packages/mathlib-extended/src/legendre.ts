/**
 * Registration of the Legendre polynomials (ticket 1111): the kernel
 * lives in `./numerics/legendre.ts`; this adapter gives `./main.ts` its
 * WGSL emit for the `(real, real) → real` signature.
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import { LEGENDRE_WGSL } from './numerics/legendre.js';

export { legendrep } from './numerics/legendre.js';

/** The real signatures' WGSL, by name. */
export const LEGENDRE_REAL_WGSL: Record<string, ShaderImpl> = {
  legendrep: {
    // `{ code }`, not a bare string: ticket 0288.
    codegen: (...args: string[]): CodeGenResult => ({
      code: `${LEGENDRE_WGSL.name}(${args.join(', ')})`,
    }),
    helpers: { [LEGENDRE_WGSL.name]: LEGENDRE_WGSL.wgsl },
  },
};
