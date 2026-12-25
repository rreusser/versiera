/**
 * The derivative rules of the built-in operations (ticket 2196; D43 R5).
 *
 * A rule is an expression in the language itself and names no target, so
 * one table serves every reader: `diff` and `grad` (`analysis/derivative.ts`)
 * build expression nodes from it, and so does the gradient a field's shader
 * computes (`analysis/field-gradient.ts`).
 *
 * In a rule, `x`, `y` and `u` are the operation's arguments in order and
 * `dx`, `dy` and `du` their derivatives. It may use numbers, `pi`,
 * arithmetic, comparisons, `if(c, a, b)` and calls of registered
 * operations. A rule with no `dx` says the operation has no derivative in
 * `x`, as `besselj(n, x)` has none in its order; where that is 0, it is
 * written `0 * dx`.
 */

import type { DerivativeRule, MultiTargetOperation } from './operation.js';

const rule = (tangent: string): DerivativeRule => ({ tangent });
/** A rule that holds along a real variable alone: the function is not analytic. */
const alongReal = (tangent: string): DerivativeRule => ({ tangent, alongReal: true });

const STEP = rule('0 * dx');

export const BUILTIN_DERIVATIVES: Readonly<Record<string, DerivativeRule>> = {
  add: rule('dx + dy'),
  subtract: rule('dx - dy'),
  multiply: rule('dx * y + x * dy'),
  divide: rule('dx / y - x * dy / y^2'),
  neg: rule('-dx'),
  inv: rule('-dx / x^2'),
  sin: rule('cos(x) * dx'),
  cos: rule('-sin(x) * dx'),
  tan: rule('dx / cos(x)^2'),
  // Not 1 / sqrt(1 - x^2): for a real x past 1, on the branch cut, that has
  // the other side's sign.
  asin: rule('dx / cos(asin(x))'),
  acos: rule('-dx / sin(acos(x))'),
  atan: rule('dx / (1 + x^2)'),
  // `atan2(x, y)`: the first argument is the ordinate.
  atan2: rule('(y * dx - x * dy) / (x^2 + y^2)'),
  sinh: rule('cosh(x) * dx'),
  cosh: rule('sinh(x) * dx'),
  tanh: rule('dx / cosh(x)^2'),
  asinh: rule('dx / sqrt(x^2 + 1)'),
  // Two roots, not sqrt(x^2 - 1): right on every branch of ℂ.
  acosh: rule('dx / (sqrt(x - 1) * sqrt(x + 1))'),
  atanh: rule('dx / (1 - x^2)'),
  sec: rule('sec(x) * tan(x) * dx'),
  csc: rule('-csc(x) * cot(x) * dx'),
  cot: rule('-dx / sin(x)^2'),
  sech: rule('-sech(x) * tanh(x) * dx'),
  csch: rule('-csch(x) * coth(x) * dx'),
  coth: rule('-dx / sinh(x)^2'),
  // Through the function itself, as asin: sqrt(1 - 1 / x^2) has the other
  // sign on part of the cut.
  asec: rule('dx / (x^2 * cos(acsc(x)))'),
  acsc: rule('-dx / (x^2 * cos(acsc(x)))'),
  acot: rule('-dx / (1 + x^2)'),
  asech: rule('-dx / (x * tanh(asech(x)))'),
  acsch: rule('-dx / (x^2 * sqrt(1 + 1 / x^2))'),
  acoth: rule('dx / (1 - x^2)'),
  sinc: rule('if(x == 0, 0, (cos(pi * x) - sinc(x)) / x) * dx'),
  exp: rule('exp(x) * dx'),
  log: rule('dx / x'),
  log2: rule('dx / (x * log(2))'),
  log10: rule('dx / (x * log(10))'),
  sqrt: rule('dx / (2 * sqrt(x))'),
  cbrt: rule('dx / (3 * cbrt(x)^2)'),
  // The `^` operator reads this rule too.
  pow: rule('y * x^(y - 1) * dx + x^y * log(x) * dy'),
  mod: rule('dx - floor(x / y) * dy'),
  fract: rule('dx'),
  // Constant between their jumps.
  floor: STEP,
  ceil: STEP,
  round: STEP,
  sign: STEP,
  min: rule('if(x <= y, dx, dy)'),
  max: rule('if(x >= y, dx, dy)'),
  // min(max(x, y), u)
  clamp: rule('if(x >= y, if(x <= u, dx, du), if(y <= u, dy, du))'),
  re: alongReal('re(dx)'),
  im: alongReal('im(dx)'),
  conj: alongReal('conj(dx)'),
  arg: alongReal('im(dx / x)'),
  abs: alongReal('re(conj(x) * dx) / abs(x)'),
};

/** `operations`, each with its rule when `rules` has one. */
export function withDerivatives(
  operations: readonly MultiTargetOperation[],
  rules: Readonly<Record<string, DerivativeRule>>
): MultiTargetOperation[] {
  return operations.map(op =>
    Object.hasOwn(rules, op.name) ? { ...op, derivative: rules[op.name] } : op
  );
}
