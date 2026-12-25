/**
 * Built-in real-arithmetic library — wraps JS `Math.*` (sin, cos, exp,
 * sqrt, …) and a few constants (pi, e) as a `MultiTargetLibrary`.
 *
 * This exists so that the runtime evaluator can resolve every bare-name
 * lookup through the same channel: the registry. Before this library
 * existed, the evaluator carried a hand-assembled `defaultMathContext`
 * shadow object that duplicated Math.*; that meant *two* sources of
 * truth for what `sin` means at runtime, and forced clients to manually
 * extend the shadow object whenever they wanted a function the registry
 * already knew about (besselj0 etc.).
 *
 * Registering this library at high priority (low number) means a
 * compiled `sin(x)` closure-resolves to `Math.sin` via `runtimeBindings()`
 * — no special case anywhere downstream.
 *
 * The `wgsl` target is populated only where WGSL has a built-in of matching
 * meaning: the emit is the bare call (`sin(x)`). `exp`, `sinh`, `cosh`,
 * `tanh`, `asinh`, `acosh`, `atanh`, `pow` and `cbrt` call WGSL helpers
 * instead, which a real GPU computes more accurately than its built-ins
 * (`real-shaders.ts`, tickets 0290, 0304 and 1151). Functions with no
 * shader built-in get a short inline expression in place of a call:
 * `log10` (ticket 0091), `round`, whose WGSL built-in rounds ties to even
 * where `Math.round` rounds them up, and `clamp`, whose built-in differs
 * from `min(max(x, lo), hi)` when lo > hi. A function with neither leaves
 * the target empty, so codegen raises `MissingEmitError`
 * instead of emitting an unresolvable name (D4).
 * The `latex` target is populated for the functions with a LaTeX
 * operator or notation (`\sin`, `\sqrt{x}`, `\left|x\right|`), moved here
 * from the typed builtin library when it was deleted (ticket 0262);
 * codegen's fallback emits the rest. The `string` target is not populated.
 */

import { createSameTextOperation } from './same-text.js';
import { BUILTIN_DERIVATIVES, withDerivatives } from './derivatives.js';
import type {
  MultiTargetOperation,
  OperationSignature,
  LibraryConstant,
  ShaderImpl,
  LaTeXImpl,
} from './operation.js';
import { latexCall, latexForm, latexOperator, latexParens } from './latex-notation.js';
import {
  acot,
  acoth,
  acsc,
  acsch,
  asec,
  asech,
  cot,
  coth,
  csc,
  csch,
  gcd,
  lcm,
  sec,
  sech,
  sinc,
} from './reciprocal.js';
import { realWgslHelperTarget } from './real-shaders.js';
import type { MultiTargetLibrary } from './operation-registry.js';
import {
  absRange,
  createConstraint,
  isPurelyReal,
  maxRanges,
  minRanges,
  monotoneRange,
  negateRange,
  pointRange,
  powerRange,
  realConstraint,
  unboundedConstraint,
  type Constraint,
  type Range,
} from './constraints.js';
import type { RealDomain } from './operation.js';
import {
  interval,
  intervalDomain,
  unionDomain,
  BINOMIAL_DOMAIN,
  FACTORIAL_DOMAIN,
  INTEGER_ARGS_DOMAIN,
  NONZERO_SECOND_DOMAIN,
  POW_DOMAIN,
  realDomainStatus,
  realPoint,
} from './real-domain.js';

/** An inline shader expression built from the already-emitted arguments. */
type ShaderEmit = (...args: string[]) => string;

/** A function's WGSL: a built-in's name, an inline emit, a helper, or `null` for none. */
type Shader = string | ShaderEmit | ShaderImpl | null;

function shaderCodegen(impl: string | ShaderEmit): ShaderEmit {
  return typeof impl === 'function' ? impl : (...args) => `${impl}(${args.join(', ')})`;
}

function shaderTargets(shader: Shader): OperationSignature['targets'] {
  if (shader === null) return {};
  return { wgsl: typeof shader === 'object' ? shader : { codegen: shaderCodegen(shader) } };
}

// Inline forms are parenthesized so they splice into any surrounding
// expression as a single operand, like a call. Arguments are emitted
// expressions, so each is parenthesized before use.

/** log10(x) = ln(x) / ln(10). WGSL has no log10 built-in. */
const LOG10_SHADER: ShaderEmit = x => `(log(${x}) * 0.4342944819032518)`;

/** On the CPU alone: a shader has no exact integer remainder of two floats. */
const NO_SHADER: Shader = null;

/**
 * asec(x) = atan2(√(x² − 1), sign x) and acsc(x) = atan2(sign x, √(x² − 1)):
 * 1/x rounds next to the branch point of acos and asin when |x| is near
 * 1, and |x| − 1 is exact there (|x|, so that x = −1 gives +0, not −0,
 * and atan2 the right side of its cut).
 */
const SIDE = (x: string) => `sqrt((abs(${x}) - 1.0) * (abs(${x}) + 1.0))`;
const RECIPROCAL_SHADERS: Record<string, Shader> = {
  sec: x => `(1.0 / cos(${x}))`,
  csc: x => `(1.0 / sin(${x}))`,
  cot: x => `(1.0 / tan(${x}))`,
  asec: x => `atan2(${SIDE(x)}, sign(${x}))`,
  acsc: x => `atan2(sign(${x}), ${SIDE(x)})`,
  acot: x => `atan(1.0 / (${x}))`,
  sech: realWgslHelperTarget('real_sech'),
  csch: realWgslHelperTarget('real_csch'),
  coth: realWgslHelperTarget('real_coth'),
  asech: realWgslHelperTarget('real_asech'),
  acsch: realWgslHelperTarget('real_acsch'),
  acoth: realWgslHelperTarget('real_acoth'),
  sinc: realWgslHelperTarget('real_sinc'),
};

/**
 * cbrt(x), odd-symmetric like `Math.cbrt`: `pow` is undefined for a
 * negative base, so take the root of |x|.
 * WGSL calls `real_cbrt` (ticket 0304), which scales |x| into [1, 8)
 * and refines with a Newton step.
 */
const CBRT_SHADER: Shader = realWgslHelperTarget('real_cbrt');

/**
 * pow(x, y) with `Math.pow`'s sign rules. Shader `pow` is undefined for
 * a negative base, and Metal returns NaN even for an integer exponent
 * (ticket 0304). WGSL calls `real_pow`, which also carries y · ln|x| in
 * two f32s.
 */
const POW_SHADER: Shader = realWgslHelperTarget('real_pow');

/**
 * round(x) with `Math.round` semantics (ties toward +∞). WGSL `round`
 * rounds ties to even, so the built-in does not match the js-runtime
 * target at x = 0.5, 2.5, -1.5….
 */
const ROUND_SHADER: ShaderEmit = x => `floor((${x}) + 0.5)`;

/**
 * mod(x, y), floored like the js-runtime target: the result has the sign
 * of y. WGSL's `%` truncates, so it is not used.
 */
const MOD_SHADER: ShaderEmit = (x, y) => `((${x}) - (${y}) * floor((${x}) / (${y})))`;

/**
 * clamp(x, lo, hi) as `min(max(x, lo), hi)`, the js-runtime target's
 * order, so a NaN anywhere gives NaN and lo > hi gives hi. Not the
 * built-in: WGSL's `clamp` may return the median instead (ticket 0640).
 */
const CLAMP_SHADER: ShaderEmit = (x, lo, hi) => `min(max(${x}, ${lo}), ${hi})`;

/**
 * factorial(n) and binomial(n, k) for whole numbers (ticket 2177), as
 * helpers with a short loop. Off the domain they return the largest f32,
 * the value a field leaves undrawn, since WGSL has no reliable `NaN`.
 * f32 overflows past 34!, so the factorial loop stops at 35 (giving
 * `inf`). The binomial loop runs over min(k, n − k) ≤ 70 factors: once
 * that passes 64 the coefficient is past f32's range, and so is the
 * partial product at 70.
 */
const FACTORIAL_WGSL = `fn real_factorial(n: f32) -> f32 {
  if (n < 0.0 || floor(n) != n) { return 3.4028234e38; }
  var r = 1.0;
  for (var i = 2.0; i <= min(n, 35.0); i = i + 1.0) {
    r = r * i;
  }
  return r;
}`;

const BINOMIAL_WGSL = `fn real_binomial(n: f32, k: f32) -> f32 {
  if (n < 0.0 || floor(n) != n || floor(k) != k) { return 3.4028234e38; }
  if (k < 0.0 || k > n) { return 0.0; }
  let j = min(k, n - k);
  var r = 1.0;
  for (var i = 1.0; i <= min(j, 70.0); i = i + 1.0) {
    r = r * (n - j + i) / i;
  }
  return r;
}`;

/** A call to one self-contained helper. */
function helperCall(name: string, code: string): ShaderImpl {
  return {
    codegen: (...args: string[]) => ({ code: `${name}(${args.join(', ')})` }),
    helpers: { [name]: code },
  };
}

const FACTORIAL_SHADER: Shader = helperCall('real_factorial', FACTORIAL_WGSL);

const BINOMIAL_SHADER: Shader = helperCall('real_binomial', BINOMIAL_WGSL);

/**
 * n! for a whole n ≥ 0; `NaN` otherwise (Γ for reals is not offered).
 * 171! is past the doubles, so the loop stops there.
 */
export function factorial(n: number): number {
  if (!(n >= 0 && Number.isInteger(n))) return NaN;
  if (n > 170) return Infinity;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/**
 * The binomial coefficient C(n, k) for a whole n ≥ 0 and an integer k:
 * 0 for k outside [0, n], `NaN` off the domain. The product
 * C(n − j + i, i) = C(n − j + i − 1, i − 1) · (n − j + i) / i stays a
 * whole number at each step, so it is exact while below 2^53; it stops
 * once it overflows.
 */
export function binomial(n: number, k: number): number {
  if (!(n >= 0 && Number.isInteger(n) && Number.isInteger(k))) return NaN;
  if (k < 0 || k > n) return 0;
  const j = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= j && r !== Infinity; i++) r = (r * (n - j + i)) / i;
  return r;
}

/** clamp(x, lo, hi): `min(max(x, lo), hi)`. */
function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

/**
 * fract(x), the fractional part `x - floor(x)` (ticket 2082): `fract(-0.25)`
 * is 0.75. WGSL's built-in `fract` is defined as the same `x - floor(x)`, so the
 * shader calls it.
 */
function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Floored modulo, `x - y·floor(x / y)`: `-1 % 3` is 2, `1 % -3` is -2.
 * The truncated remainder `x % y` is exact, so `y` is added only where
 * the signs differ: `((x % y) + y) % y` rounded every result to a
 * multiple of `ulp(y)` (`mod(0.3, 1)` was 0.30000000000000004, and
 * `mod(1, 1e22)` was 0).
 */
function mod(x: number, y: number): number {
  const r = x % y;
  // A zero takes the sign of `y`, as every other result does.
  if (r === 0) return y < 0 ? -0 : 0;
  return r < 0 !== y < 0 ? r + y : r;
}

/**
 * LaTeX emits, keyed by operation name. LaTeX is type-agnostic, so each
 * applies to the operation's real signature as is.
 */
/** LaTeX for each operation (ticket 0320): notation where there is some. */
const LATEX: Record<string, LaTeXImpl> = {
  sec: latexCall('\\sec'),
  csc: latexCall('\\csc'),
  cot: latexCall('\\cot'),
  asec: latexOperator('arcsec'),
  acsc: latexOperator('arccsc'),
  acot: latexOperator('arccot'),
  sech: latexOperator('sech'),
  csch: latexOperator('csch'),
  coth: latexCall('\\coth'),
  asech: latexOperator('arsech'),
  acsch: latexOperator('arcsch'),
  acoth: latexOperator('arcoth'),
  sinc: latexOperator('sinc'),
  gcd: latexCall('\\gcd'),
  lcm: latexOperator('lcm'),
  sin: latexCall('\\sin'),
  cos: latexCall('\\cos'),
  tan: latexCall('\\tan'),
  asin: latexCall('\\arcsin'),
  acos: latexCall('\\arccos'),
  atan: latexCall('\\arctan'),
  atan2: latexOperator('atan2'),
  sinh: latexCall('\\sinh'),
  cosh: latexCall('\\cosh'),
  tanh: latexCall('\\tanh'),
  asinh: latexOperator('arsinh'),
  acosh: latexOperator('arcosh'),
  atanh: latexOperator('artanh'),
  log: latexCall('\\ln'),
  log2: latexCall('\\log_2'),
  log10: latexCall('\\log_{10}'),
  exp: latexCall('\\exp'),
  sqrt: latexForm(x => `\\sqrt{${x}}`),
  cbrt: latexForm(x => `\\sqrt[3]{${x}}`),
  pow: latexForm((x, y) => `${latexParens(x)}^{${y}}`),
  mod: latexOperator('mod'),
  abs: latexForm(x => `\\left|${x}\\right|`),
  sign: latexOperator('sgn'),
  floor: latexForm(x => `\\left\\lfloor ${x} \\right\\rfloor`),
  ceil: latexForm(x => `\\left\\lceil ${x} \\right\\rceil`),
  round: latexOperator('round'),
  min: latexCall('\\min'),
  max: latexCall('\\max'),
  clamp: latexOperator('clamp'),
  // `n!` for a name or a number, `(n + 1)!` otherwise.
  factorial: latexForm(n => (/^(?:[A-Za-z0-9.]+|\\[A-Za-z]+)$/.test(n) ? n : latexParens(n)) + '!'),
  binomial: latexForm((n, k) => `\\binom{${n}}{${k}}`),
};

/** Argument names where the default `x`, `y` misreads (ticket 1368). */
const PARAMS: Record<string, string[]> = {
  atan2: ['y', 'x'],
  pow: ['x', 'y'],
  mod: ['x', 'y'],
  min: ['x', 'y'],
  max: ['x', 'y'],
  clamp: ['x', 'lo', 'hi'],
  factorial: ['n'],
  binomial: ['n', 'k'],
  gcd: ['a', 'b'],
  lcm: ['a', 'b'],
};

function latexTarget(name: string): OperationSignature['targets'] {
  return LATEX[name] ? { latex: LATEX[name] } : {};
}

/**
 * Reference metadata (ticket 0030): every operation this library
 * registers needs a full name and documentation, since the docs site's
 * function reference is generated from the registry. Each `url` points
 * at MDN's page for the `Math` function the js-runtime target calls
 * (ticket 0252); `round` documents `Math.round`'s ties-up rule. `mod`,
 * `clamp` and `fract` have no `Math` function, so they point at the operation
 * itself, as do `factorial` and `binomial`.
 */
const META_TEXT: Record<string, { fullName: string; documentation: string }> = {
  sin: { fullName: 'Sine', documentation: 'The sine of x, in radians.' },
  cos: { fullName: 'Cosine', documentation: 'The cosine of x, in radians.' },
  tan: { fullName: 'Tangent', documentation: 'The tangent of x, in radians.' },
  asin: { fullName: 'Arc sine', documentation: 'The arc sine of x, in radians.' },
  acos: { fullName: 'Arc cosine', documentation: 'The arc cosine of x, in radians.' },
  atan: { fullName: 'Arc tangent', documentation: 'The arc tangent of x, in radians.' },
  atan2: {
    fullName: 'Two-argument arc tangent',
    documentation: 'The angle of the point (x, y) from the positive x-axis, called as atan2(y, x).',
  },
  sinh: { fullName: 'Hyperbolic sine', documentation: 'The hyperbolic sine of x.' },
  cosh: { fullName: 'Hyperbolic cosine', documentation: 'The hyperbolic cosine of x.' },
  tanh: { fullName: 'Hyperbolic tangent', documentation: 'The hyperbolic tangent of x.' },
  asinh: {
    fullName: 'Inverse hyperbolic sine',
    documentation: 'The inverse hyperbolic sine of x: the y with sinh(y) = x.',
  },
  acosh: {
    fullName: 'Inverse hyperbolic cosine',
    documentation:
      'The inverse hyperbolic cosine of x: the y ≥ 0 with cosh(y) = x. Real for x ≥ 1; complex below.',
  },
  atanh: {
    fullName: 'Inverse hyperbolic tangent',
    documentation:
      'The inverse hyperbolic tangent of x: the y with tanh(y) = x. Real for −1 < x < 1; ±∞ at ±1; complex beyond.',
  },
  sec: { fullName: 'Secant', documentation: 'The secant of x, in radians: 1 / cos(x).' },
  csc: { fullName: 'Cosecant', documentation: 'The cosecant of x, in radians: 1 / sin(x).' },
  cot: { fullName: 'Cotangent', documentation: 'The cotangent of x, in radians: 1 / tan(x).' },
  asec: {
    fullName: 'Arc secant',
    documentation:
      'The arc secant of x, in radians: the y in [0, π] with sec(y) = x. Real for |x| ≥ 1; complex between.',
  },
  acsc: {
    fullName: 'Arc cosecant',
    documentation:
      'The arc cosecant of x, in radians: the y in [−π/2, π/2] with csc(y) = x. Real for |x| ≥ 1; complex between.',
  },
  acot: {
    fullName: 'Arc cotangent',
    documentation:
      'The arc cotangent of x, in radians: atan(1/x), in (−π/2, π/2], so it is odd and jumps at 0.',
  },
  sech: {
    fullName: 'Hyperbolic secant',
    documentation: 'The hyperbolic secant of x: 1 / cosh(x).',
  },
  csch: {
    fullName: 'Hyperbolic cosecant',
    documentation: 'The hyperbolic cosecant of x: 1 / sinh(x).',
  },
  coth: {
    fullName: 'Hyperbolic cotangent',
    documentation: 'The hyperbolic cotangent of x: 1 / tanh(x).',
  },
  asech: {
    fullName: 'Inverse hyperbolic secant',
    documentation:
      'The inverse hyperbolic secant of x: the y ≥ 0 with sech(y) = x. Real for 0 < x ≤ 1; complex elsewhere.',
  },
  acsch: {
    fullName: 'Inverse hyperbolic cosecant',
    documentation: 'The inverse hyperbolic cosecant of x: the y with csch(y) = x.',
  },
  acoth: {
    fullName: 'Inverse hyperbolic cotangent',
    documentation:
      'The inverse hyperbolic cotangent of x: the y with coth(y) = x. Real for |x| > 1; ±∞ at ±1; complex between.',
  },
  sinc: {
    fullName: 'Normalized sinc function',
    documentation: 'sin(πx) / (πx), and 1 at 0: 0 at every other whole number.',
  },
  gcd: {
    fullName: 'Greatest common divisor',
    documentation:
      'The greatest whole number that divides both a and b: gcd(12, 18) is 6. NaN where a or b is not whole.',
  },
  lcm: {
    fullName: 'Least common multiple',
    documentation:
      'The least whole number that a and b both divide: lcm(4, 6) is 12. NaN where a or b is not whole.',
  },
  exp: { fullName: 'Exponential', documentation: 'e raised to the power x.' },
  log: { fullName: 'Natural logarithm', documentation: 'The natural (base e) logarithm of x.' },
  log2: { fullName: 'Base-2 logarithm', documentation: 'The base-2 logarithm of x.' },
  log10: { fullName: 'Base-10 logarithm', documentation: 'The base-10 logarithm of x.' },
  sqrt: { fullName: 'Square root', documentation: 'The non-negative square root of x.' },
  cbrt: {
    fullName: 'Cube root',
    documentation: 'The real cube root of x; negative for negative x.',
  },
  pow: { fullName: 'Power', documentation: 'x raised to the power y; the same as x ** y.' },
  abs: { fullName: 'Absolute value', documentation: 'The absolute value of x.' },
  sign: { fullName: 'Sign', documentation: 'The sign of x: -1, 0 or 1.' },
  floor: { fullName: 'Floor', documentation: 'The largest integer less than or equal to x.' },
  ceil: { fullName: 'Ceiling', documentation: 'The smallest integer greater than or equal to x.' },
  fract: {
    fullName: 'Fractional part',
    documentation:
      "The fractional part of x, x - floor(x), in [0, 1): fract(2.75) and fract(-0.25) are 0.75. It repeats a color map: colormap(fract(t), 'sinebow') goes round the map once per unit of t, where the map alone holds its end color outside [0, 1].",
  },
  round: { fullName: 'Round', documentation: 'x rounded to the nearest integer; ties round up.' },
  mod: {
    fullName: 'Modulo',
    documentation:
      'The remainder of x divided by y, with the sign of y; the same as x % y. -1 % 3 is 2.',
  },
  min: { fullName: 'Minimum', documentation: 'The smaller of x and y.' },
  max: { fullName: 'Maximum', documentation: 'The larger of x and y.' },
  clamp: {
    fullName: 'Clamp',
    documentation:
      'x limited to the interval [lo, hi], called as clamp(x, lo, hi); the same as min(max(x, lo), hi), so it is hi when lo > hi.',
  },
  factorial: {
    fullName: 'Factorial',
    documentation:
      'n! = 1 · 2 · … · n for a whole number n ≥ 0; factorial(0) is 1 and factorial(5) is 120. NaN for a negative or non-whole n. Past 170 it is ∞ (past 34 on the GPU).',
  },
  binomial: {
    fullName: 'Binomial coefficient',
    documentation:
      'The number of ways to choose k of n things, n! / (k! (n − k)!), for whole numbers n ≥ 0 and k: binomial(5, 2) is 10, and it is 0 for k < 0 or k > n. NaN for a negative or non-whole n, or a non-whole k.',
  },
};

const MDN_MATH =
  'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/';

/** Pages for the operations that are not a `Math` function. */
const URLS: Record<string, string> = {
  sec: 'https://en.wikipedia.org/wiki/Trigonometric_functions',
  csc: 'https://en.wikipedia.org/wiki/Trigonometric_functions',
  cot: 'https://en.wikipedia.org/wiki/Trigonometric_functions',
  asec: 'https://en.wikipedia.org/wiki/Inverse_trigonometric_functions',
  acsc: 'https://en.wikipedia.org/wiki/Inverse_trigonometric_functions',
  acot: 'https://en.wikipedia.org/wiki/Inverse_trigonometric_functions',
  sech: 'https://en.wikipedia.org/wiki/Hyperbolic_functions',
  csch: 'https://en.wikipedia.org/wiki/Hyperbolic_functions',
  coth: 'https://en.wikipedia.org/wiki/Hyperbolic_functions',
  asech: 'https://en.wikipedia.org/wiki/Inverse_hyperbolic_functions',
  acsch: 'https://en.wikipedia.org/wiki/Inverse_hyperbolic_functions',
  acoth: 'https://en.wikipedia.org/wiki/Inverse_hyperbolic_functions',
  sinc: 'https://en.wikipedia.org/wiki/Sinc_function',
  gcd: 'https://en.wikipedia.org/wiki/Greatest_common_divisor',
  lcm: 'https://en.wikipedia.org/wiki/Least_common_multiple',
  mod: 'https://en.wikipedia.org/wiki/Modulo',
  clamp: 'https://en.wikipedia.org/wiki/Clamp_(function)',
  fract: 'https://en.wikipedia.org/wiki/Fractional_part',
  factorial: 'https://en.wikipedia.org/wiki/Factorial',
  binomial: 'https://en.wikipedia.org/wiki/Binomial_coefficient',
};

const META: Record<
  string,
  { fullName: string; documentation: string; url: string; params?: string[] }
> = Object.fromEntries(
  Object.entries(META_TEXT).map(([name, text]) => [
    name,
    {
      ...text,
      url: URLS[name] ?? MDN_MATH + name,
      ...(PARAMS[name] ? { params: PARAMS[name] } : {}),
    },
  ])
);

/**
 * Constraint rules (tickets 0225, 0122): the range of each function over
 * its arguments' ranges, read by the type phase (`analysis/type.ts`) and
 * by CAS constraint inference (`cas/constraint-inference.ts`). A rule
 * claims only what it can prove: it reads the arguments' real ranges, so
 * it applies only when every argument is provably real (imaginary part
 * ≡ 0) and returns an unbounded constraint otherwise. The CAS looks a rule
 * up by the arguments' inferred types, which can be `unknown`, so the real
 * signature's rule can be handed a constraint that is not real.
 * A function with no rule here gets an unbounded constraint, which is
 * sound but proves nothing.
 */
type ConstraintRule = (args: Constraint[]) => Constraint;

/** A rule that applies only when every argument is purely real. */
function realRule(f: (args: Constraint[]) => Constraint): ConstraintRule {
  return args => (args.every(isPurelyReal) ? f(args) : unboundedConstraint());
}

/** A rule from the real range of one argument to a real range. */
function unaryRule(f: (r: Range) => Range): ConstraintRule {
  return realRule(([a]) => createConstraint(f(a.real), pointRange(0)));
}

/** A rule from the real ranges of two arguments to a real range. */
function binaryRule(f: (a: Range, b: Range) => Range): ConstraintRule {
  return realRule(([a, b]) => createConstraint(f(a.real, b.real), pointRange(0)));
}

/**
 * sqrt, only over an argument that is provably ≥ 0. A possibly negative
 * argument gives `NaN` at runtime (D10), which no real range contains, so
 * the rule then claims nothing.
 */
const SQRT_RULE: ConstraintRule = realRule(([a]) =>
  a.real.min.value >= 0
    ? createConstraint(monotoneRange(a.real, Math.sqrt), pointRange(0))
    : unboundedConstraint()
);

const UNIT_INTERVAL: ConstraintRule = realRule(() => realConstraint(-1, true, 1, true));

/**
 * fract(x) is in [0, 1) as a real function, but in doubles (and f32, as
 * the WGSL spec notes) a tiny negative x rounds to 1: `-1e-20 - (-1)` is
 * 1. So the end is closed, as for `mod`.
 */
const FRACT_RULE: ConstraintRule = realRule(() => realConstraint(0, true, 1, true));

/**
 * Real domains (ADR D30 §1, ticket 0209): where each real algorithm gives
 * the ℂ-correct value. A function not listed is total on ℝ. An endpoint
 * is in the domain only where both algorithms agree. `log` includes 0,
 * where both give `-∞`, so `log(abs(x))` is real (D30 §1, amended
 * 2026-12-15, ticket 2181), and so do `log2` and `log10` (ticket 2201).
 */
const NONNEGATIVE = interval(0, true, Infinity, false);
const DOMAINS: Record<string, RealDomain> = {
  // Real for |x| ≥ 1, non-real between; acoth is ±∞ at ±1.
  asec: unionDomain(
    [interval(-Infinity, false, -1, true), interval(1, true, Infinity, false)],
    true,
    '|x| ≥ 1'
  ),
  acsc: unionDomain(
    [interval(-Infinity, false, -1, true), interval(1, true, Infinity, false)],
    true,
    '|x| ≥ 1'
  ),
  acoth: unionDomain(
    [interval(-Infinity, false, -1, false), interval(1, false, Infinity, false)],
    true,
    '|x| > 1'
  ),
  // asech(0) is +∞; real on (0, 1], non-real for x < 0 and x > 1.
  asech: intervalDomain([interval(0, false, 1, true)], true),
  gcd: INTEGER_ARGS_DOMAIN,
  lcm: INTEGER_ARGS_DOMAIN,
  sqrt: intervalDomain([NONNEGATIVE], true),
  log: intervalDomain([NONNEGATIVE], true),
  log2: intervalDomain([NONNEGATIVE], true),
  log10: intervalDomain([NONNEGATIVE], true),
  asin: intervalDomain([interval(-1, true, 1, true)], true),
  acos: intervalDomain([interval(-1, true, 1, true)], true),
  acosh: intervalDomain([interval(1, true, Infinity, false)], true),
  // atanh(±1) is ±∞, which ℂ has as well; left out, as D30 §1 says.
  atanh: intervalDomain([interval(-1, false, 1, false)], true),
  pow: POW_DOMAIN,
  mod: NONZERO_SECOND_DOMAIN,
  factorial: FACTORIAL_DOMAIN,
  binomial: BINOMIAL_DOMAIN,
};

/**
 * A rule that applies only where the arguments are provably inside the
 * function's real domain: elsewhere the real algorithm can give `NaN`,
 * which no range contains, so the rule claims nothing.
 */
function insideRule(name: string, f: (args: Constraint[]) => Constraint): ConstraintRule {
  return args =>
    realDomainStatus(DOMAINS[name], args) === 'inside' ? f(args) : unboundedConstraint();
}

/**
 * An increasing function, over its real domain. Finite endpoints are
 * closed: in doubles an open end can be reached (`acos(5e-324)` is
 * exactly π/2), as for `exp` below.
 */
function increasingRule(name: string, fn: (x: number) => number): ConstraintRule {
  return insideRule(name, ([a]) => createConstraint(monotoneRange(a.real, fn), pointRange(0)));
}

/** `r` with every finite endpoint closed (`5e-324 ** 2` underflows to 0). */
function closed(r: Range): Range {
  return {
    min: { value: r.min.value, inclusive: Number.isFinite(r.min.value) },
    max: { value: r.max.value, inclusive: Number.isFinite(r.max.value) },
  };
}

/** pow(x, c) for a constant real exponent: the range of x^c. */
const POW_RULE: ConstraintRule = insideRule('pow', ([base, exponent]) => {
  const c = realPoint(exponent);
  if (c === undefined) return unboundedConstraint();
  return createConstraint(closed(powerRange(base.real, c)), pointRange(0));
});

/**
 * mod(x, y) has the sign of y and |mod(x, y)| < |y|; the rounding of the
 * floored remainder can reach y itself (`-1e-20 % 3` is 3), so that end
 * is closed.
 */
const MOD_RULE: ConstraintRule = insideRule('mod', ([, y]) => {
  const { min, max } = y.real;
  if (min.value > 0) return realConstraint(0, true, max.value, Number.isFinite(max.value));
  if (max.value < 0) return realConstraint(min.value, Number.isFinite(min.value), 0, true);
  return unboundedConstraint();
});

/**
 * factorial over whole n in [a, b]: [ceil(a)!, floor(b)!], increasing
 * (0! = 1! = 1); ∞ at an unbounded end.
 */
const FACTORIAL_RULE: ConstraintRule = insideRule('factorial', ([n]) => {
  const { min, max } = n.real;
  const hi = Number.isFinite(max.value) ? factorial(Math.floor(max.value)) : Infinity;
  return realConstraint(factorial(Math.max(0, Math.ceil(min.value))), true, hi, true);
});

/** binomial(n, k) ≥ 0: it is 0 for k outside [0, n]. */
const BINOMIAL_RULE: ConstraintRule = insideRule('binomial', () =>
  realConstraint(0, true, Infinity, true)
);

// Ranges are of the double-precision results, not of the real functions:
// `exp`, `tanh` and `atan` saturate (exp(-800) is 0, tanh(20) is 1,
// atan(1e17) is π/2, exp(5e-324) is 1), so their finite endpoints are
// closed even where the mathematical range is open (ticket 0122).
const RULES: Record<string, ConstraintRule> = {
  sech: unaryRule(() => ({
    min: { value: 0, inclusive: true },
    max: { value: 1, inclusive: true },
  })),
  sin: UNIT_INTERVAL,
  cos: UNIT_INTERVAL,
  asin: increasingRule('asin', Math.asin),
  // acos is decreasing: the image of −a under v ↦ acos(−v), which increases.
  acos: insideRule('acos', ([a]) =>
    createConstraint(
      monotoneRange(negateRange(a.real), v => Math.acos(-v)),
      pointRange(0)
    )
  ),
  atan: unaryRule(r => monotoneRange(r, Math.atan)),
  // atan2 gives −π for a −0 y, so both ends are closed.
  atan2: realRule(() => realConstraint(-Math.PI, true, Math.PI, true)),
  sinh: unaryRule(r => monotoneRange(r, Math.sinh)),
  // cosh is even and increasing on [0, ∞).
  cosh: unaryRule(r => monotoneRange(absRange(r), Math.cosh)),
  tanh: unaryRule(r => monotoneRange(r, Math.tanh)),
  asinh: unaryRule(r => monotoneRange(r, Math.asinh)),
  acosh: increasingRule('acosh', Math.acosh),
  atanh: increasingRule('atanh', Math.atanh),
  exp: unaryRule(r => monotoneRange(r, Math.exp)),
  log: increasingRule('log', Math.log),
  log2: increasingRule('log2', Math.log2),
  log10: increasingRule('log10', Math.log10),
  sqrt: SQRT_RULE,
  cbrt: unaryRule(r => monotoneRange(r, Math.cbrt)),
  pow: POW_RULE,
  mod: MOD_RULE,
  abs: unaryRule(absRange),
  sign: unaryRule(r => monotoneRange(r, Math.sign)),
  floor: unaryRule(r => monotoneRange(r, Math.floor)),
  ceil: unaryRule(r => monotoneRange(r, Math.ceil)),
  round: unaryRule(r => monotoneRange(r, Math.round)),
  fract: FRACT_RULE,
  min: binaryRule(minRanges),
  max: binaryRule(maxRanges),
  clamp: realRule(([x, lo, hi]) =>
    createConstraint(minRanges(maxRanges(x.real, lo.real), hi.real), pointRange(0))
  ),
  factorial: FACTORIAL_RULE,
  binomial: BINOMIAL_RULE,
};

/**
 * A real operation's `evaluate` is its function itself (ticket 2642): a
 * closure around it would be one body shared by every operation, whose
 * inner call V8 cannot inline.
 */
type Evaluate = (...args: unknown[]) => unknown;

function unaryReal(
  name: string,
  fn: (x: number) => number,
  shader: Shader = name
): MultiTargetOperation {
  const sig: OperationSignature = {
    argTypes: ['real'],
    returnType: 'real',
    ...(DOMAINS[name] ? { realDomain: DOMAINS[name] } : {}),
    targets: {
      'js-runtime': {
        evaluate: fn as Evaluate,
        ...(RULES[name] ? { constraintRule: RULES[name] } : {}),
      },
      ...shaderTargets(shader),
      ...latexTarget(name),
    },
  };
  return { name, ...META[name], signatures: [sig] };
}

function binaryReal(
  name: string,
  fn: (x: number, y: number) => number,
  shader: Shader = name
): MultiTargetOperation {
  const sig: OperationSignature = {
    argTypes: ['real', 'real'],
    returnType: 'real',
    ...(DOMAINS[name] ? { realDomain: DOMAINS[name] } : {}),
    targets: {
      'js-runtime': {
        evaluate: fn as Evaluate,
        ...(RULES[name] ? { constraintRule: RULES[name] } : {}),
      },
      ...shaderTargets(shader),
      ...latexTarget(name),
    },
  };
  return { name, ...META[name], signatures: [sig] };
}

function ternaryReal(
  name: string,
  fn: (x: number, y: number, w: number) => number,
  shader: Shader = name
): MultiTargetOperation {
  const sig: OperationSignature = {
    argTypes: ['real', 'real', 'real'],
    returnType: 'real',
    ...(DOMAINS[name] ? { realDomain: DOMAINS[name] } : {}),
    targets: {
      'js-runtime': {
        evaluate: fn as Evaluate,
        ...(RULES[name] ? { constraintRule: RULES[name] } : {}),
      },
      ...shaderTargets(shader),
      ...latexTarget(name),
    },
  };
  return { name, ...META[name], signatures: [sig] };
}

export function createBuiltinRealOperations(): MultiTargetOperation[] {
  return [
    // Trig
    unaryReal('sin', Math.sin),
    unaryReal('cos', Math.cos),
    unaryReal('tan', Math.tan),
    unaryReal('asin', Math.asin),
    unaryReal('acos', Math.acos),
    unaryReal('atan', Math.atan),
    binaryReal('atan2', Math.atan2),
    // Hyperbolic
    // WGSL helpers, not the built-ins: ticket 0290, `real-shaders.ts`.
    unaryReal('sinh', Math.sinh, realWgslHelperTarget('real_sinh')),
    unaryReal('cosh', Math.cosh, realWgslHelperTarget('real_cosh')),
    unaryReal('tanh', Math.tanh, realWgslHelperTarget('real_tanh')),
    // Ticket 1151: from log1p, not the built-ins' log forms, which cancel.
    unaryReal('asinh', Math.asinh, realWgslHelperTarget('real_asinh')),
    unaryReal('acosh', Math.acosh, realWgslHelperTarget('real_acosh')),
    unaryReal('atanh', Math.atanh, realWgslHelperTarget('real_atanh')),
    // Reciprocals and their inverses (`reciprocal.ts`, ticket 2799)
    unaryReal('sec', sec, RECIPROCAL_SHADERS.sec),
    unaryReal('csc', csc, RECIPROCAL_SHADERS.csc),
    unaryReal('cot', cot, RECIPROCAL_SHADERS.cot),
    unaryReal('asec', asec, RECIPROCAL_SHADERS.asec),
    unaryReal('acsc', acsc, RECIPROCAL_SHADERS.acsc),
    unaryReal('acot', acot, RECIPROCAL_SHADERS.acot),
    unaryReal('sech', sech, RECIPROCAL_SHADERS.sech),
    unaryReal('csch', csch, RECIPROCAL_SHADERS.csch),
    unaryReal('coth', coth, RECIPROCAL_SHADERS.coth),
    unaryReal('asech', asech, RECIPROCAL_SHADERS.asech),
    unaryReal('acsch', acsch, RECIPROCAL_SHADERS.acsch),
    unaryReal('acoth', acoth, RECIPROCAL_SHADERS.acoth),
    unaryReal('sinc', sinc, RECIPROCAL_SHADERS.sinc),
    // Exp / log
    unaryReal('exp', Math.exp, realWgslHelperTarget('real_exp')),
    unaryReal('log', Math.log),
    unaryReal('log2', Math.log2),
    unaryReal('log10', Math.log10, LOG10_SHADER),
    // Roots / powers
    unaryReal('sqrt', Math.sqrt),
    unaryReal('cbrt', Math.cbrt, CBRT_SHADER),
    binaryReal('pow', Math.pow, POW_SHADER),
    // The `%` operator: the parser emits `a % b` as `mod(a, b)`.
    binaryReal('mod', mod, MOD_SHADER),
    // Rounding / sign
    unaryReal('abs', Math.abs),
    unaryReal('sign', Math.sign),
    unaryReal('floor', Math.floor),
    unaryReal('ceil', Math.ceil),
    unaryReal('round', Math.round, ROUND_SHADER),
    unaryReal('fract', fract),
    // Min/max (binary forms — variadic dispatch is a separate concern)
    binaryReal('min', Math.min),
    binaryReal('max', Math.max),
    ternaryReal('clamp', clamp, CLAMP_SHADER),
    // Counting, for whole numbers (ticket 2177)
    unaryReal('factorial', factorial, FACTORIAL_SHADER),
    binaryReal('binomial', binomial, BINOMIAL_SHADER),
    binaryReal('gcd', gcd, NO_SHADER),
    binaryReal('lcm', lcm, NO_SHADER),
    // Built by the compiler from a comparison of strings (ticket 1955)
    createSameTextOperation(),
  ];
}

export function createBuiltinRealConstants(): LibraryConstant[] {
  return [
    {
      name: 'pi',
      value: Math.PI,
      fullName: 'Pi',
      documentation: 'The ratio of a circle’s circumference to its diameter (π).',
    },
    {
      name: 'e',
      value: Math.E,
      fullName: "Euler's number",
      documentation: 'The base of the natural logarithm (e).',
    },
    {
      name: 'phi',
      value: (1 + Math.sqrt(5)) / 2,
      fullName: 'Golden ratio',
      documentation: 'The golden ratio, (1 + √5) / 2 (φ).',
      url: 'https://en.wikipedia.org/wiki/Golden_ratio',
    },
  ];
}

/**
 * Bundle JS `Math.*` + canonical constants as a `MultiTargetLibrary`.
 *
 * Priority `25` — higher (numerically lower) than the built-in complex
 * library (50) and the extended library (100). When multiple libraries provide the
 * same name, this one wins for runtime evaluation because direct
 * `Math.sin` is the canonical real-valued impl and there's no benefit
 * to routing through the extended library's wrapper.
 */
export function createBuiltinRealLibrary(): MultiTargetLibrary {
  return {
    name: 'builtin-real',
    version: '0.1.0',
    priority: 25,
    operations: withDerivatives(createBuiltinRealOperations(), BUILTIN_DERIVATIVES),
    constants: createBuiltinRealConstants(),
  };
}
