/**
 * Helpers for operations' `latex` emits (ticket 0320), shared by the
 * core libraries and mathlib-extended so calls read alike: `\sin(x)`,
 * `J_1(x)`, `\operatorname{erf}(x)`, with `\left( \right)` only around a
 * tall argument such as a fraction.
 */

import type { LaTeXImpl } from './operation.js';

/** `(s)`, or `\left(s\right)` when `s` holds a fraction or another tall form. */
export function latexParens(s: string): string {
  return /\\frac|\\sqrt|\\left/.test(s) ? `\\left(${s}\\right)` : `(${s})`;
}

/** An emit that prints `head(args…)`: `latexCall('\\sin')`, `latexCall('J_0')`. */
export function latexCall(head: string): LaTeXImpl {
  return { codegen: (...args: string[]) => `${head}${latexParens(args.join(', '))}` };
}

/** An emit for a named operator LaTeX has no macro for: `\operatorname{erf}(x)`. */
export function latexOperator(name: string): LaTeXImpl {
  return latexCall(`\\operatorname{${name}}`);
}

/** An emit from a template over the printed arguments: `latexForm(x => \`\\lfloor ${x} \\rfloor\`)`. */
export function latexForm(form: (...args: string[]) => string): LaTeXImpl {
  return { codegen: form };
}
