// LaTeX for the extended functions (ticket 0320): standard notation where
// there is some. A function missing here prints as
// `\operatorname{name}(…)`, which is how the latex target shows any call
// without an emit.

import type { LaTeXImpl } from '@versiera/mathlib';
import { latexCall, latexForm, latexOperator, latexParens } from '@versiera/mathlib';

export const EXTENDED_LATEX: Record<string, LaTeXImpl> = {
  airyai: latexOperator('Ai'),
  airyaiprime: latexCall("\\operatorname{Ai}'"),
  airybi: latexOperator('Bi'),
  airybiprime: latexCall("\\operatorname{Bi}'"),
  besselj0: latexCall('J_0'),
  besselj1: latexCall('J_1'),
  bessely0: latexCall('Y_0'),
  bessely1: latexCall('Y_1'),
  beta: latexCall('\\mathrm{B}'),
  gamma: latexCall('\\Gamma'),
  digamma: latexCall('\\psi'),
  trigamma: latexCall('\\psi_1'),
  riemannZeta: latexCall('\\zeta'),
  dirichletEta: latexCall('\\eta'),
  ellipk: latexCall('K'),
  ellipe: latexCall('E'),
  erf: latexOperator('erf'),
  erfc: latexOperator('erfc'),
  fresnelc: latexCall('C'),
  fresnels: latexCall('S'),
  faddeeva: latexCall('w'),
  // Ticket 1130. Dawson's F is DLMF's letter, but a bare F(x) reads as
  // any function F; daw names it, as erf names the error function.
  erfi: latexOperator('erfi'),
  dawson: latexOperator('daw'),
  ci: latexOperator('Ci'),
  si: latexOperator('Si'),
  lambertW: latexCall('W_0'),
  lambertWm1: latexCall('W_{-1}'),
  // Integer-order Bessel family (ticket 1101): the order as a subscript.
  besselj: besselForm('J'),
  bessely: besselForm('Y'),
  besseli: besselForm('I'),
  besselk: besselForm('K'),
  hankel1: besselForm('H^{(1)}'),
  hankel2: besselForm('H^{(2)}'),
  // Zeros (ticket 1217), in DLMF's letters.
  besseljzero: latexForm((n, k) => `j_{${n},${k}}`),
  besseljprimezero: latexForm((n, k) => `j'_{${n},${k}}`),
  besselyzero: latexForm((n, k) => `y_{${n},${k}}`),
  besselyprimezero: latexForm((n, k) => `y'_{${n},${k}}`),
  airyaizero: latexForm(n => `a_{${n}}`),
  airyaiprimezero: latexForm(n => `a'_{${n}}`),
  airybizero: latexForm(n => `b_{${n}}`),
  airybiprimezero: latexForm(n => `b'_{${n}}`),
  // Legendre polynomials (ticket 1111).
  legendrep: besselForm('P'),
  // Spherical Bessel functions (ticket 1105).
  sphericalbesselj: besselForm('j'),
  sphericalbessely: besselForm('y'),
  sphericalbesseli: besselForm('i'),
  sphericalbesselk: besselForm('k'),
  sphericalhankel1: besselForm('h^{(1)}'),
  sphericalhankel2: besselForm('h^{(2)}'),
};

/**
 * Argument names (ticket 1368) where the default `x`, `y` (`z`, `w` for
 * complex numbers) misreads: the function reference prints each call's
 * notation with them, `J_{n}(x)` rather than `J_{x}(y)`.
 */
const ORDER_X = ['n', 'x'];
export const EXTENDED_PARAMS: Record<string, string[]> = {
  am: ['u', 'm'],
  sn: ['u', 'm'],
  cn: ['u', 'm'],
  dn: ['u', 'm'],
  beta: ['a', 'b'],
  ellipk: ['m'],
  ellipe: ['m'],
  riemannZeta: ['s'],
  dirichletEta: ['s'],
  besselj: ORDER_X,
  bessely: ORDER_X,
  besseli: ORDER_X,
  besselk: ORDER_X,
  hankel1: ['n', 'z'],
  hankel2: ['n', 'z'],
  besseljzero: ['n', 'k'],
  besseljprimezero: ['n', 'k'],
  besselyzero: ['n', 'k'],
  besselyprimezero: ['n', 'k'],
  airyaizero: ['n'],
  airyaiprimezero: ['n'],
  airybizero: ['n'],
  airybiprimezero: ['n'],
  legendrep: ['l', 'x'],
  sphericalbesselj: ORDER_X,
  sphericalbessely: ORDER_X,
  sphericalbesseli: ORDER_X,
  sphericalbesselk: ORDER_X,
  sphericalhankel1: ['n', 'z'],
  sphericalhankel2: ['n', 'z'],
};

/** `J_{n}(z)`: the first argument, the order, as a subscript. */
function besselForm(head: string): LaTeXImpl {
  return latexForm((n, z) => `${head}_{${n}}${latexParens(z)}`);
}
