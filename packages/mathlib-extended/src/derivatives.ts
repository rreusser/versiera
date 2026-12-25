/**
 * The derivative rules of the extended functions (ticket 2196), in the form
 * `@versiera/core`'s `DerivativeRule` describes: `x` and `y` are the
 * arguments, `dx` and `dy` their derivatives. From DLMF (the section
 * beside each group). `test/derivatives.test.ts` compares every one with
 * a central difference.
 *
 * Not here, so a limit: functions whose derivative is no function of this
 * library (`trigamma`, `riemannZeta`, `dirichletEta`), and functions of
 * whole numbers (the zeros of Bessel and Airy functions). A
 * Bessel function has a rule in its argument and none in its order.
 */

import type { DerivativeRule } from '@versiera/mathlib';

const rule = (tangent: string): DerivativeRule => ({ tangent });

/** J, Y and H: DLMF 10.6.1. */
const cylinder = (f: string) => rule(`(${f}(x - 1, y) - ${f}(x + 1, y)) / 2 * dy`);
/** The spherical j, y, h and k: DLMF 10.51.2 and 10.51.5. */
const spherical = (f: string) => rule(`(x / y * ${f}(x, y) - ${f}(x + 1, y)) * dy`);
/** Both branches of Lambert W: DLMF 4.13.4. */
const lambert = (f: string) => rule(`dx / (exp(${f}(x)) * (1 + ${f}(x)))`);

export const EXTENDED_DERIVATIVES: Readonly<Record<string, DerivativeRule>> = {
  // 10.6, 10.29, 10.51
  besselj0: rule('-besselj1(x) * dx'),
  besselj1: rule('(besselj0(x) - besselj(2, x)) / 2 * dx'),
  bessely0: rule('-bessely1(x) * dx'),
  bessely1: rule('(bessely0(x) - bessely(2, x)) / 2 * dx'),
  besselj: cylinder('besselj'),
  bessely: cylinder('bessely'),
  hankel1: cylinder('hankel1'),
  hankel2: cylinder('hankel2'),
  besseli: rule('(besseli(x - 1, y) + besseli(x + 1, y)) / 2 * dy'),
  besselk: rule('-(besselk(x - 1, y) + besselk(x + 1, y)) / 2 * dy'),
  sphericalbesselj: spherical('sphericalbesselj'),
  sphericalbessely: spherical('sphericalbessely'),
  sphericalbesselk: spherical('sphericalbesselk'),
  sphericalhankel1: spherical('sphericalhankel1'),
  sphericalhankel2: spherical('sphericalhankel2'),
  sphericalbesseli: rule('(x / y * sphericalbesseli(x, y) + sphericalbesseli(x + 1, y)) * dy'),
  // 9.2
  airyai: rule('airyaiprime(x) * dx'),
  airyaiprime: rule('x * airyai(x) * dx'),
  airybi: rule('airybiprime(x) * dx'),
  airybiprime: rule('x * airybi(x) * dx'),
  // 5.2, 5.12
  gamma: rule('gamma(x) * digamma(x) * dx'),
  digamma: rule('trigamma(x) * dx'),
  beta: rule(
    'beta(x, y) * ((digamma(x) - digamma(x + y)) * dx + (digamma(y) - digamma(x + y)) * dy)'
  ),
  // 6.2, 7.2, 7.10, 25.12
  si: rule('sinc(x / pi) * dx'),
  ci: rule('cos(x) / x * dx'),
  erf: rule('2 / sqrt(pi) * exp(-x^2) * dx'),
  erfc: rule('-2 / sqrt(pi) * exp(-x^2) * dx'),
  erfi: rule('2 / sqrt(pi) * exp(x^2) * dx'),
  dawson: rule('(1 - 2 * x * dawson(x)) * dx'),
  faddeeva: rule('(2 * i / sqrt(pi) - 2 * x * faddeeva(x)) * dx'),
  fresnelc: rule('cos(pi * x^2 / 2) * dx'),
  fresnels: rule('sin(pi * x^2 / 2) * dx'),
  spence: rule('log(x) / (1 - x) * dx'),
  // 4.13
  lambertW: lambert('lambertW'),
  lambertWm1: lambert('lambertWm1'),
  // 14.10.5, in the argument
  legendrep: rule('(x + 1) * (legendrep(x + 1, y) - y * legendrep(x, y)) / (y^2 - 1) * dy'),
  // 19.4, 22.13, in the parameter m; the elliptic functions in their argument
  ellipk: rule('(ellipe(x) - (1 - x) * ellipk(x)) / (2 * x * (1 - x)) * dx'),
  ellipe: rule('(ellipe(x) - ellipk(x)) / (2 * x) * dx'),
  am: rule('dn(x, y) * dx'),
  sn: rule('cn(x, y) * dn(x, y) * dx'),
  cn: rule('-sn(x, y) * dn(x, y) * dx'),
  dn: rule('-y * sn(x, y) * cn(x, y) * dx'),
};
