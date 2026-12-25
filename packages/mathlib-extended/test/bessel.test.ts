/**
 * The integer-order Bessel family's registration (ticket 1101): the
 * signatures `createExtendedLibrary()` adds, how calls resolve, their
 * WGSL and LaTeX. The kernels' accuracy is `numerics/bessel.test.ts`.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { composeRegistry, createMath } from '@versiera/core';

const REAL = ['besselj', 'bessely', 'besseli', 'besselk'];
const COMPLEX_ONLY = ['hankel1', 'hankel2'];

test('Bessel family: real (n, x) and complex (n, z) signatures', t => {
  const reg = composeRegistry([createExtendedLibrary()]);
  for (const name of REAL) {
    const r = reg.findSignature(name, ['real', 'real']);
    t.equal(r?.returnType, 'real', `${name}(real, real) is real`);
    t.ok(r?.targets.wgsl, `${name}(real, real) has a real WGSL kernel`);
    t.ok(r?.realDomain, `${name}(real, real) declares its domain`);
    const c = reg.findSignature(name, ['real', 'complex']);
    t.equal(c?.returnType, 'complex', `${name}(real, complex) is complex`);
    t.ok(c?.targets.wgsl, `${name}(real, complex) has WGSL`);
  }
  for (const name of COMPLEX_ONLY) {
    t.notOk(
      reg.getAllSignatures(name).some(s => s.returnType === 'real'),
      `${name} has no real signature`
    );
    const m = reg.findSignatureMatch(name, ['real', 'real']);
    t.equal(m?.signature.returnType, 'complex', `${name}(real, real) promotes to complex`);
  }
  t.end();
});

test('Bessel family: evaluate through createMath', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-13 * Math.max(1, Math.abs(b));
  t.ok(close(m.evaluate('besselj(0, 2.5)'), -0.048383776468198), 'J₀(2.5)');
  t.ok(close(m.evaluate('bessely(1, 2.5)'), 0.14591813796678577), 'Y₁(2.5)');
  t.ok(close(m.evaluate('besseli(2, 1)'), 0.13574766976703828), 'I₂(1)');
  t.ok(close(m.evaluate('besselk(0, 3)'), 0.03473950438627925), 'K₀(3)');
  t.ok(Number.isNaN(m.evaluate('bessely(0, -1)')), 'real Y(−1) is NaN (not real)');
  t.ok(close(m.evaluate('re(hankel1(0, 2.5))'), -0.048383776468198), 'Re H₀⁽¹⁾(2.5) = J₀(2.5)');
  t.ok(close(m.evaluate('im(hankel1(0, 2.5))'), 0.498070359615232), 'Im H₀⁽¹⁾(2.5) = Y₀(2.5)');
  // |J₁(2 + i)|, mpmath.
  t.ok(close(m.evaluate('abs(besselj(1, 2 + i))'), 0.7946537512965076), '|J₁(2 + i)|');
  t.end();
});

test('Bessel family: LaTeX puts the order in the subscript', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  t.equal(m.latex('besselj(n, x)'), 'J_{n}(x)');
  t.equal(m.latex('hankel1(0, k * r)'), 'H^{(1)}_{0}(k r)');
  t.equal(m.latex('besselk(1, x / 2)'), 'K_{1}\\left(\\frac{x}{2}\\right)');
  t.end();
});

test('Bessel family: every operation has a url and documentation', t => {
  for (const op of createExtendedOperations().filter(o =>
    [...REAL, ...COMPLEX_ONLY].includes(o.name)
  )) {
    t.ok(op.url && op.documentation && op.fullName, op.name);
  }
  t.end();
});
