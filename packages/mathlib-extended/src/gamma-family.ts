/**
 * Registration of ticket 1099's kernels (`./numerics/gamma-family.ts`):
 * complex signatures for `digamma`, `trigamma`, `beta` and
 * `dirichletEta`, and the real `trigamma`, `riemannZeta` (ticket 1191)
 * and `dirichletEta` shaders. The only file that
 * knows how the numerics meet the registry.
 *
 * The WGSL helpers the kernels call by name but do not define (ln Γ, ζ
 * and complex arithmetic, ticket 0297) come from the helper lists that
 * `gamma(complex)` and `riemannZeta(complex)` already declare, so the
 * shader text is shared, not copied.
 */

import type { CodeGenResult, OperationSignature, ShaderImpl } from '@versiera/mathlib';
import { COMPLEX_SIGNATURES, zetaHeightLimit } from './complex.js';
import { EXTENDED_LATEX } from './latex.js';
import {
  WGSL_ENTRY,
  WGSL_EXTERNALS,
  WGSL_HELPERS,
  complexBeta,
  complexDigamma,
  complexDirichletEta,
  complexTrigamma,
  type Complex,
} from './numerics/gamma-family.js';

interface Pooled {
  wgsl: string;
  deps: string[];
}

/** Every helper by name: ticket 0297's, then this ticket's. */
const POOL: Record<string, Pooled> = (() => {
  const pool: Record<string, Pooled> = {};
  for (const impl of [COMPLEX_SIGNATURES.gamma.wgsl, COMPLEX_SIGNATURES.riemannZeta.wgsl]) {
    for (const [name, wgsl] of Object.entries(impl.helpers ?? {})) {
      pool[name] = { wgsl, deps: impl.helperDependencies?.[name] ?? [] };
    }
  }
  for (const name of WGSL_EXTERNALS) {
    if (!pool[name]) throw new Error(`gamma-family: no WGSL helper ${name}`);
  }
  for (const h of Object.values(WGSL_HELPERS)) pool[h.name] = { wgsl: h.wgsl, deps: h.deps };
  return pool;
})();

/** `name` and everything it calls, dependencies first. */
function closure(name: string): string[] {
  const out: string[] = [];
  const visit = (n: string): void => {
    if (out.includes(n)) return;
    const h = POOL[n];
    if (!h) throw new Error(`gamma-family: no WGSL helper ${n}`);
    for (const d of h.deps) visit(d);
    out.push(n);
  };
  visit(name);
  return out;
}

/** A call to helper `entry`, declaring its closure. */
function call(entry: string): ShaderImpl {
  const helpers: Record<string, string> = {};
  const helperDependencies: Record<string, string[]> = {};
  for (const n of closure(entry)) {
    helpers[n] = POOL[n].wgsl;
    if (POOL[n].deps.length) helperDependencies[n] = POOL[n].deps;
  }
  // `{ code }`, not a bare string: ticket 0288.
  return {
    codegen: (...args: string[]): CodeGenResult => ({ code: `${entry}(${args.join(', ')})` }),
    helpers,
    helperDependencies,
  };
}

function asComplex(v: unknown): Complex {
  return typeof v === 'number' ? { re: v, im: 0 } : (v as Complex);
}

function complexSignature(
  name: keyof typeof WGSL_ENTRY.complex,
  arity: 1 | 2,
  evaluate: (...args: unknown[]) => Complex
): OperationSignature {
  return {
    argTypes: Array.from({ length: arity }, () => 'complex'),
    returnType: 'complex',
    targets: {
      'js-runtime': { evaluate },
      wgsl: call(WGSL_ENTRY.complex[name]),
      ...(EXTENDED_LATEX[name] ? { latex: EXTENDED_LATEX[name] } : {}),
    },
  };
}

/** The real functions' WGSL (ticket 1099), by name. */
export const GAMMA_REAL_SHADERS: Record<string, ShaderImpl> = {
  trigamma: call(WGSL_ENTRY.real.trigamma),
  riemannZeta: call(WGSL_ENTRY.real.riemannZeta),
  dirichletEta: call(WGSL_ENTRY.real.dirichletEta),
};

/** The complex signatures ticket 1099 adds, by name; ζ's is ticket 0297's, in `./complex.ts`. */
export const GAMMA_COMPLEX: Record<string, OperationSignature> = {
  digamma: complexSignature('digamma', 1, z => complexDigamma(asComplex(z))),
  trigamma: complexSignature('trigamma', 1, z => complexTrigamma(asComplex(z))),
  beta: complexSignature('beta', 2, (a, b) => complexBeta(asComplex(a), asComplex(b))),
  dirichletEta: {
    ...complexSignature('dirichletEta', 1, s => complexDirichletEta(asComplex(s))),
    limit: zetaHeightLimit('dirichletEta'),
  },
};
