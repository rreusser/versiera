/**
 * The spherical Bessel functions' registration (ticket 1105): the
 * signatures `createExtendedLibrary()` adds, how calls resolve, their LaTeX,
 * and j₀ against stdlib's (normalized) sinc. The kernels' accuracy is
 * `numerics/spherical-bessel.test.ts`.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { composeRegistry, createMath } from '@versiera/core';

const REAL = ['sphericalbesselj', 'sphericalbessely', 'sphericalbesseli', 'sphericalbesselk'];
const COMPLEX_ONLY = ['sphericalhankel1', 'sphericalhankel2'];

test('spherical Bessel: real (n, x) and complex (n, z) signatures', t => {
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

test('spherical Bessel: evaluate through createMath', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-14 * Math.max(1, Math.abs(b));
  for (const x of [0.4, 2.5, -6.1]) {
    t.ok(
      close(m.evaluate(`sphericalbesselj(0, ${x})`), m.evaluate(`sinc(${x} / pi)`)),
      `j₀(${x}) = sinc(x/π): stdlib's sinc is normalized`
    );
  }
  // mpmath: sqrt(pi/(2x)) besselj(n + 1/2, x) and friends.
  t.ok(close(m.evaluate('sphericalbesselj(2, 2.5)'), 0.2600667294889052), 'j₂(2.5)');
  t.ok(close(m.evaluate('sphericalbessely(1, 2.5)'), -0.1112058791540732), 'y₁(2.5)');
  t.ok(
    close(m.evaluate('sphericalbessely(1, -2.5)'), -0.1112058791540732),
    'y₁(−2.5) = y₁(2.5): real, no cut'
  );
  t.ok(close(m.evaluate('sphericalbesselk(0, 3)'), ((Math.PI / 2) * Math.exp(-3)) / 3), 'k₀(3)');
  t.ok(close(m.evaluate('im(sphericalhankel1(0, 2))'), -Math.cos(2) / 2), 'Im h₀⁽¹⁾(2) = y₀(2)');
  t.ok(Number.isNaN(m.evaluate('sphericalbesselj(-1, 2)')), 'a negative order is NaN');
  t.end();
});

test('spherical Bessel: LaTeX puts the order in the subscript', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  t.equal(m.latex('sphericalbesselj(l, k * r)'), 'j_{l}(k r)');
  t.equal(m.latex('sphericalhankel1(0, x)'), 'h^{(1)}_{0}(x)');
  t.end();
});

test('spherical Bessel: every operation has a url and documentation', t => {
  const ops = createExtendedOperations().filter(o => [...REAL, ...COMPLEX_ONLY].includes(o.name));
  t.equal(ops.length, 6, 'six operations');
  for (const op of ops) t.ok(op.url && op.documentation && op.fullName, op.name);
  t.end();
});
