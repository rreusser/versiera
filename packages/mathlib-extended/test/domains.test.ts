/**
 * Ticket 0209 (ADR D30 §1): every real extended signature with a restricted
 * real domain declares it, and the declarations agree with sampling the
 * implementation.
 */

import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import {
  auditRealDomains,
  composeRegistry,
  describeRealDomain,
  isRealSignature,
  realConstraint,
  realDomainStatus,
  realLiteralConstraint,
} from '@versiera/core';

/**
 * Signatures the audit cannot check because their implementation is
 * missing (ticket 0446). The last test fails once one is fixed, so the
 * entry is removed then.
 */
const KNOWN_BROKEN: string[] = [];

/** `name: problem at (args)` lines, for a readable failure. */
function report(findings: ReturnType<typeof auditRealDomains>): string[] {
  return findings
    .filter(f => !KNOWN_BROKEN.includes(f.signature))
    .map(f => `${f.signature}: ${f.problem} at (${f.at.join(', ')})`);
}

test('the composed registry: every real signature agrees with its declared domain', t => {
  const registry = composeRegistry([createExtendedLibrary()]);
  t.deepEqual(report(auditRealDomains(registry)), [], 'no findings');
  t.end();
});

/**
 * The extended functions whose real domain is not all of ℝ, with the
 * domain the reference shows and whether a complex signature exists.
 * Most have none: D30 P3 computes them in ℝ off their domain (`NaN`).
 * A new restricted function fails the audit above until it declares a
 * domain, and then fails here until it is listed.
 */
const RESTRICTED: Record<string, { domain: string; complex: boolean }> = {
  bessely0: { domain: '(0, ∞)', complex: false },
  bessely1: { domain: '(0, ∞)', complex: false },
  // Ticket 1101; their complex signatures are (real, complex), not counted here.
  besselj: { domain: 'integer n, x ∈ ℝ', complex: false },
  bessely: { domain: 'integer n, x > 0', complex: false },
  besseli: { domain: 'integer n, x ∈ ℝ', complex: false },
  besselk: { domain: 'integer n, x > 0', complex: false },
  besseljzero: { domain: 'integers n ≥ 0, k ≥ 1', complex: false },
  besseljprimezero: { domain: 'integers n ≥ 0, k ≥ 1', complex: false },
  besselyzero: { domain: 'integers n ≥ 0, k ≥ 1', complex: false },
  besselyprimezero: { domain: 'integers n ≥ 0, k ≥ 1', complex: false },
  airyaizero: { domain: 'integer n ≥ 1', complex: false },
  airyaiprimezero: { domain: 'integer n ≥ 1', complex: false },
  airybizero: { domain: 'integer n ≥ 1', complex: false },
  airybiprimezero: { domain: 'integer n ≥ 1', complex: false },
  legendrep: { domain: 'integer l ≥ 0, x ∈ ℝ', complex: false },
  sphericalbesselj: { domain: 'integer n ≥ 0, x ∈ ℝ', complex: false },
  sphericalbessely: { domain: 'integer n ≥ 0, x ≠ 0', complex: false },
  sphericalbesseli: { domain: 'integer n ≥ 0, x ∈ ℝ', complex: false },
  sphericalbesselk: { domain: 'integer n ≥ 0, x ≠ 0', complex: false },
  ci: { domain: '(0, ∞)', complex: false },
  ellipk: { domain: '(−∞, 1)', complex: false },
  ellipe: { domain: '(−∞, 1]', complex: false },
  spence: { domain: '[0, ∞)', complex: false },
  gamma: { domain: 'x ∉ {0, −1, −2, …}', complex: true },
  digamma: { domain: 'x ∉ {0, −1, −2, …}', complex: true },
  trigamma: { domain: 'x ∉ {0, −1, −2, …}', complex: true },
  riemannZeta: { domain: 's ≠ 1', complex: true },
  beta: { domain: 'a, b ∉ {0, −1, −2, …}', complex: true },
  lambertW: { domain: '[−1/e, ∞)', complex: true },
  lambertWm1: { domain: '[−1/e, 0)', complex: true },
};

test('the extended library declares exactly the listed restricted domains', t => {
  const registry = composeRegistry([createExtendedLibrary()]);
  const declared: Record<string, { domain: string; complex: boolean }> = {};
  const lib = createExtendedLibrary();
  for (const op of lib.operations) {
    for (const sig of op.signatures) {
      if (!isRealSignature(sig) || !sig.realDomain) continue;
      declared[op.name] = {
        domain: describeRealDomain(sig.realDomain, sig.argTypes.length),
        complex: registry
          .getAllSignatures(op.name)
          .some(s => s.argTypes.length === sig.argTypes.length && s.argTypes[0] === 'complex'),
      };
    }
  }
  t.deepEqual(declared, RESTRICTED);
  t.end();
});

test("range rules with the extended library: erf, and builtin-real's acosh inside its domain, nothing outside it", t => {
  const registry = composeRegistry([createExtendedLibrary()]);
  const rule = (name: string) => registry.findOperation(name, ['real'])?.constraintRule;
  const erf = rule('erf')!([realConstraint(-Infinity, false, Infinity, false)]);
  t.deepEqual([erf.real.min.value, erf.real.max.value], [-1, 1], 'erf in [−1, 1]');
  const acosh = rule('acosh')!([realConstraint(1, true, 10, true)]);
  t.equal(acosh.real.min.value, 0, 'acosh over [1, 10] starts at 0');
  const off = rule('acosh')!([realConstraint(0, true, 10, true)]);
  t.equal(off.real.min.value, -Infinity, 'acosh over [0, 10] claims nothing (NaN below 1)');
  t.end();
});

test('a point is inside or outside each extended domain, never maybe', t => {
  const registry = composeRegistry([createExtendedLibrary()]);
  const gamma = registry.findSignature('gamma', ['real'])!.realDomain;
  const at = (v: number) => realDomainStatus(gamma, [realLiteralConstraint(v)]);
  t.deepEqual([at(-2), at(-1.5), at(0), at(0.5)], ['outside', 'inside', 'outside', 'inside']);
  t.equal(
    realDomainStatus(gamma, [realConstraint(-2, false, -1, false)]),
    'inside',
    '(−2, −1) avoids every pole'
  );
  t.equal(
    realDomainStatus(gamma, [realConstraint(-2, true, -1, false)]),
    'maybe',
    '[−2, −1) reaches a pole'
  );
  t.end();
});

test('the known-broken list is still broken (ticket 0446)', t => {
  const broken = auditRealDomains(composeRegistry([createExtendedLibrary()]))
    .filter(f => f.problem === 'has no js-runtime implementation')
    .map(f => f.signature)
    .sort();
  t.deepEqual(broken, [...KNOWN_BROKEN].sort(), 'remove an entry from KNOWN_BROKEN once fixed');
  t.end();
});
