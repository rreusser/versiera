/**
 * Built-in complex arithmetic library.
 *
 * Registers `add`, `subtract`, `multiply`, `divide`, `neg`, `inv` with
 * complex signatures alongside their real counterparts, and the complex
 * elementary functions of ticket 0072 (`exp`, `log`, `sqrt`, `pow`, the
 * trig and hyperbolic functions, `abs`, `arg`, `conj`, `re`, `im`) as
 * complex signatures of the same names as their real versions — see
 * `complex-functions.ts` for the implementations and branch cuts. The shader
 * targets emit `cmul`/`cdiv`/`cinv` calls and declare the helpers via
 * the registry's `helpers` mechanism — which the compiler collects via
 * `HelperDependencyGraph` and emits once per shader.
 *
 * Real signatures declare their shader implementations too: the raw
 * operator, `(a + b)`, `(a * b)`, `(-a)`, `(1.0 / a)` (ticket 0235), so
 * the registry alone says real arithmetic runs on every target. Codegen
 * consults the registry only when some operand is complex, so real-only
 * programs keep their n-ary raw emission, while any operand-pair that
 * promotes to `complex` flows through the helpers.
 *
 * The helper library is constructed to play nicely with codegen's
 * coercion plan: `findSignatureMatch('multiply', ['real', 'complex'])`
 * resolves to the complex signature with `coercions = [complex, null]`,
 * which the compiler turns into `cmul(vec2f(a, 0.0), b)` at the call
 * site.
 */

import type {
  LaTeXImpl,
  MultiTargetOperation,
  OperationSignature,
  ShaderImpl,
  StrictRule,
} from './operation.js';
import {
  ALWAYS_STRICT,
  POWER_STRICT,
  PRODUCT_STRICT,
  QUOTIENT_STRICT,
  SUM_STRICT,
} from './real-domain.js';
import { BUILTIN_DERIVATIVES, withDerivatives } from './derivatives.js';
import { latexCall, latexForm, latexOperator } from './latex-notation.js';
import { createInPolygonOperation, createPolygonDistanceOperation } from './polygon.js';
import { createFourierOperations } from './fourier.js';
import { createPolynomialRootsOperation } from './polynomial-roots.js';
import type { MultiTargetLibrary } from './operation-registry.js';
import {
  absRange,
  createConstraint,
  createRange,
  isPurelyImaginary,
  isPurelyReal,
  modulusConstraint,
  monotoneRange,
  pointRange,
  realConstraint,
  unboundedConstraint,
  type Constraint,
} from './constraints.js';
import {
  CMUL_WGSL,
  cabs,
  cacos,
  cacosh,
  carg,
  casin,
  casinh,
  catan,
  catanh,
  cconj,
  ccos,
  ccosh,
  cexp,
  cim,
  clog,
  cinv,
  cpow,
  cre,
  csin,
  csinh,
  csqrt,
  ctan,
  ctanh,
  wgslHelperClosure,
  wgslHelperDependencies,
  type ComplexValue as CValue,
} from './complex-functions.js';
import {
  csec,
  ccsc,
  ccot,
  casec,
  cacsc,
  cacot,
  csech,
  ccsch,
  ccoth,
  casech,
  cacsch,
  cacoth,
  csinc,
} from './reciprocal.js';

/**
 * `cdiv` and `cinv` divide by |b|², which overflows f32 past |b| ≈ 1.8e19
 * and flushes to 0 under |b| ≈ 1e-19 (ticket 0309). They first scale b
 * by a power of two near max(|b.x|, |b.y|), which is exact, so the
 * quotient keeps the unscaled formula's rounding and is finite wherever
 * the result is. The last division by `s` stays apart from `dot(c, c)`,
 * whose product with `s` could overflow.
 */
const CDIV_WGSL =
  'fn cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n' +
  '  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));\n' +
  '  let c = b / s;\n' +
  '  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;\n' +
  '}';

const CINV_WGSL =
  'fn cinv(a: vec2<f32>) -> vec2<f32> {\n' +
  '  let s = exp2(floor(log2(max(abs(a.x), abs(a.y)))));\n' +
  '  let c = a / s;\n' +
  '  return vec2<f32>(c.x, -c.y) / dot(c, c) / s;\n' +
  '}';

type ComplexValue = CValue;

function isComplex(v: unknown): v is ComplexValue {
  return typeof v === 'object' && v !== null && 're' in v && 'im' in v;
}

function asComplex(v: unknown): ComplexValue {
  if (typeof v === 'number') return { re: v, im: 0 };
  if (isComplex(v)) return v;
  throw new TypeError(`Expected complex or real number, got ${typeof v}`);
}

function complex(re: number, im: number): ComplexValue {
  return { re, im };
}

function cmulRuntime(a: ComplexValue, b: ComplexValue): ComplexValue {
  return complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}

/**
 * A power of two near max(|z.re|, |z.im|): dividing by it is exact, and
 * it keeps |z|² in range (ticket 0309, as the shader helpers).
 */
function scaleOf(z: ComplexValue): number {
  return 2 ** Math.floor(Math.log2(Math.max(Math.abs(z.re), Math.abs(z.im))));
}

function cdivRuntime(a: ComplexValue, b: ComplexValue): ComplexValue {
  const s = scaleOf(b);
  const cr = b.re / s;
  const ci = b.im / s;
  const d = cr * cr + ci * ci;
  return complex((a.re * cr + a.im * ci) / d / s, (a.im * cr - a.re * ci) / d / s);
}

/**
 * A real signature. `shader` is the raw-operator emit (ticket 0235).
 */
function realSig(
  argCount: 1 | 2,
  returnType: 'real',
  evaluate: (...args: unknown[]) => unknown,
  shader: (...args: string[]) => string
): OperationSignature {
  const argTypes = argCount === 1 ? ['real'] : ['real', 'real'];
  return {
    argTypes,
    returnType,
    targets: {
      'js-runtime': { evaluate },
      wgsl: { codegen: shader },
    },
  };
}

function complexBinarySig(
  returnType: 'complex',
  evaluate: (...args: unknown[]) => unknown,
  shader: ShaderImpl
): OperationSignature {
  return {
    argTypes: ['complex', 'complex'],
    returnType,
    targets: {
      'js-runtime': { evaluate },
      wgsl: shader,
    },
  };
}

function complexUnarySig(
  returnType: 'complex',
  evaluate: (...args: unknown[]) => unknown,
  shader: ShaderImpl
): OperationSignature {
  return {
    argTypes: ['complex'],
    returnType,
    targets: {
      'js-runtime': { evaluate },
      wgsl: shader,
    },
  };
}

/** A call to the one helper `name`. */
function helperCall(name: string, code: string): ShaderImpl {
  return {
    codegen: (...args: string[]) => ({ code: `${name}(${args.join(', ')})` }),
    helpers: { [name]: code },
  };
}

/**
 * Build the complete list of complex-aware operations.
 *
 * Each operation is registered with both its real signature (raw
 * operator emission on shader targets, no helpers) and its complex signature (helper-
 * backed in shader targets). The registry's promotion rules cover the
 * mixed-type cases.
 */
export function createComplexOperations(): MultiTargetOperation[] {
  const ops: MultiTargetOperation[] = [];

  // ── add ─────────────────────────────────────────────────────────
  ops.push({
    name: 'add',
    fullName: 'Add',
    documentation: 'Addition for real and complex numbers',
    params: ['a', 'b'],
    signatures: [
      realSig(
        2,
        'real',
        (x, y) => (x as number) + (y as number),
        (a, b) => `(${a} + ${b})`
      ),
      complexBinarySig(
        'complex',
        (a, b) => {
          const ca = asComplex(a);
          const cb = asComplex(b);
          return complex(ca.re + cb.re, ca.im + cb.im);
        },
        { codegen: (a, b) => `(${a} + ${b})` }
      ),
    ],
  });

  // ── subtract ────────────────────────────────────────────────────
  ops.push({
    name: 'subtract',
    fullName: 'Subtract',
    documentation: 'Subtraction for real and complex numbers',
    params: ['a', 'b'],
    signatures: [
      realSig(
        2,
        'real',
        (x, y) => (x as number) - (y as number),
        (a, b) => `(${a} - ${b})`
      ),
      complexBinarySig(
        'complex',
        (a, b) => {
          const ca = asComplex(a);
          const cb = asComplex(b);
          return complex(ca.re - cb.re, ca.im - cb.im);
        },
        { codegen: (a, b) => `(${a} - ${b})` }
      ),
    ],
  });

  // ── multiply ────────────────────────────────────────────────────
  ops.push({
    name: 'multiply',
    fullName: 'Multiply',
    documentation: 'Multiplication for real and complex numbers',
    params: ['a', 'b'],
    signatures: [
      realSig(
        2,
        'real',
        (x, y) => (x as number) * (y as number),
        (a, b) => `(${a} * ${b})`
      ),
      complexBinarySig(
        'complex',
        (a, b) => cmulRuntime(asComplex(a), asComplex(b)),
        helperCall('cmul', CMUL_WGSL)
      ),
    ],
  });

  // ── divide ──────────────────────────────────────────────────────
  ops.push({
    name: 'divide',
    fullName: 'Divide',
    documentation: 'Division for real and complex numbers',
    params: ['a', 'b'],
    signatures: [
      realSig(
        2,
        'real',
        (x, y) => (x as number) / (y as number),
        (a, b) => `(${a} / ${b})`
      ),
      complexBinarySig(
        'complex',
        (a, b) => cdivRuntime(asComplex(a), asComplex(b)),
        helperCall('cdiv', CDIV_WGSL)
      ),
    ],
  });

  // ── neg ─────────────────────────────────────────────────────────
  ops.push({
    name: 'neg',
    fullName: 'Negate',
    documentation: 'Unary negation for real and complex numbers',
    signatures: [
      realSig(
        1,
        'real',
        x => -(x as number),
        a => `(-${a})`
      ),
      complexUnarySig(
        'complex',
        a => {
          const c = asComplex(a);
          return complex(-c.re, -c.im);
        },
        { codegen: a => `(-${a})` }
      ),
    ],
  });

  // ── inv ─────────────────────────────────────────────────────────
  ops.push({
    name: 'inv',
    fullName: 'Reciprocal',
    documentation: 'Reciprocal (1/x) for real and complex numbers',
    signatures: [
      realSig(
        1,
        'real',
        x => 1 / (x as number),
        a => `(1.0 / ${a})`
      ),
      complexUnarySig('complex', a => cinv(asComplex(a)), helperCall('cinv', CINV_WGSL)),
    ],
  });

  ops.push(...createComplexFunctionOperations());
  ops.push(createInPolygonOperation(), createPolygonDistanceOperation());
  ops.push(...createFourierOperations());
  ops.push(createPolynomialRootsOperation());

  return ops.map(op => withStrict(URLS[op.name] ? { ...op, url: URLS[op.name] } : op));
}

/**
 * Strict positions of the complex signatures (ADR D30 §2, ticket 0209):
 * where a non-real argument forces a non-real result, and `NaN` maps to
 * `NaN` in the real algorithm. Each entry needs a proof; see D30's table.
 * `sqrt` and `log` are inverses of functions that map ℝ into ℝ, so a
 * real output forces a real input. `exp`, `sin`, `cos`, `abs`, `re`,
 * `im`, `arg` and `pow`'s exponent are not strict (`exp(iπ) = −1`).
 */
const STRICT: Record<string, StrictRule> = {
  add: SUM_STRICT,
  subtract: SUM_STRICT,
  multiply: PRODUCT_STRICT,
  divide: QUOTIENT_STRICT,
  neg: ALWAYS_STRICT,
  // 1 / u: the `r / u` row with r = 1.
  inv: ALWAYS_STRICT,
  pow: POWER_STRICT,
  sqrt: ALWAYS_STRICT,
  log: ALWAYS_STRICT,
  // The same proof (ticket 1098): each inverts a function mapping ℝ into
  // ℝ (sin, cos, tan, sinh, cosh, tanh), so a real output forces a real
  // input; and the real algorithms map NaN to NaN.
  asin: ALWAYS_STRICT,
  acos: ALWAYS_STRICT,
  atan: ALWAYS_STRICT,
  asinh: ALWAYS_STRICT,
  acosh: ALWAYS_STRICT,
  atanh: ALWAYS_STRICT,
  asec: ALWAYS_STRICT,
  acsc: ALWAYS_STRICT,
  acot: ALWAYS_STRICT,
  asech: ALWAYS_STRICT,
  acsch: ALWAYS_STRICT,
  acoth: ALWAYS_STRICT,
};

/** Attach `STRICT`'s rule to the operation's all-complex signature. */
function withStrict(op: MultiTargetOperation): MultiTargetOperation {
  const rule = STRICT[op.name];
  if (!rule) return op;
  return {
    ...op,
    signatures: op.signatures.map(sig =>
      sig.argTypes.every(t => t === 'complex') ? { ...sig, strict: rule } : sig
    ),
  };
}

/**
 * A `js-runtime` implementation that accepts real numbers too (the
 * registry promotes a real argument to this signature without changing
 * the runtime value).
 */
function liftUnary<R>(fn: (z: CValue) => R): (...args: unknown[]) => R {
  return (a: unknown) => fn(asComplex(a));
}

/**
 * A one-argument complex function: `name(complex) -> returnType`.
 * `wgsl` is either a helper (`{ helper: 'cexp' }`, emitted as
 * `cexp(z)` with the helper and its dependencies declared) or an inline
 * expression.
 */
/**
 * LaTeX for the functions only the complex library has (ticket 0320).
 * The rest (`sin`, `exp`, `abs`, …) share builtin-real's emits: the
 * latex target looks an emit up by name.
 */
const COMPLEX_LATEX: Record<string, LaTeXImpl> = {
  re: latexOperator('Re'),
  im: latexOperator('Im'),
  arg: latexCall('\\arg'),
  conj: latexForm(z => `\\overline{${z}}`),
  // The extended library's notation (its `latex.ts`), here too: without that library only
  // the complex signature carries these names.
  asinh: latexOperator('arsinh'),
  acosh: latexOperator('arcosh'),
  atanh: latexOperator('artanh'),
};

function complexFunction(
  name: string,
  fullName: string,
  documentation: string,
  returnType: 'complex' | 'real',
  evaluate: (z: CValue) => unknown,
  wgsl: { helper: string } | ((z: string) => string),
  /** The result's range over the argument's box (ticket 0225). */
  constraintRule?: (args: Constraint[]) => Constraint
): MultiTargetOperation {
  let wgslImpl: ShaderImpl;
  if (typeof wgsl === 'function') {
    wgslImpl = { codegen: (z: string) => wgsl(z) };
  } else {
    const helpers = wgslHelperClosure(wgsl.helper);
    wgslImpl = {
      codegen: (z: string) => ({ code: `${wgsl.helper}(${z})` }),
      helpers,
      helperDependencies: wgslHelperDependencies(helpers),
    };
  }
  return {
    name,
    fullName,
    documentation,
    signatures: [
      {
        argTypes: ['complex'],
        returnType,
        targets: {
          'js-runtime': {
            evaluate: liftUnary(evaluate),
            ...(constraintRule ? { constraintRule } : {}),
          },
          wgsl: wgslImpl,
          ...(COMPLEX_LATEX[name] ? { latex: COMPLEX_LATEX[name] } : {}),
        },
      },
    ],
  };
}

/**
 * sin and cos of a purely imaginary argument iy: sin(iy) = i·sinh(y) is
 * imaginary, and cos(iy) = cosh(y) is real and ≥ 1. These are the
 * results the typed builtin library's `imaginary` overloads gave type
 * and constraint inference before it was removed (ticket 0262); an
 * imaginary-typed argument now reaches the complex signature.
 */
const SIN_RULE = ([z]: Constraint[]): Constraint =>
  z && isPurelyImaginary(z)
    ? createConstraint(pointRange(0), monotoneRange(z.imag, Math.sinh, true))
    : unboundedConstraint();

const COS_RULE = ([z]: Constraint[]): Constraint =>
  z && isPurelyImaginary(z)
    ? createConstraint(monotoneRange(absRange(z.imag), Math.cosh, true), pointRange(0))
    : unboundedConstraint();

/**
 * sqrt of a real argument x (D30 §1, ticket 0209): √x for x ≥ 0 and
 * i·√(−x) for x < 0, so re ≥ 0 and im ≥ 0, each bounded by the part of
 * the argument's range on its side of 0.
 */
const CSQRT_RULE = ([z]: Constraint[]): Constraint => {
  if (!z || !isPurelyReal(z)) return unboundedConstraint();
  const { min, max } = z.real;
  if (Number.isNaN(min.value) || Number.isNaN(max.value)) return unboundedConstraint();
  const side = (lo: number, hi: number) =>
    createRange(Math.sqrt(Math.max(lo, 0)), true, Math.sqrt(Math.max(hi, 0)), Number.isFinite(hi));
  return createConstraint(side(min.value, max.value), side(-max.value, -min.value));
};

/**
 * log of a real argument: its imaginary part is 0 for x > 0 and π for
 * x < 0 (and for −0, as `atan2(0, −0)` is π), so it lies in [0, π].
 */
const CLOG_RULE = ([z]: Constraint[]): Constraint =>
  z && isPurelyReal(z)
    ? createConstraint(
        createRange(-Infinity, false, Infinity, false),
        createRange(0, true, Math.PI, true)
      )
    : unboundedConstraint();

/**
 * asinh of a real argument is real and increasing (ticket 1098), so a
 * provably real argument that reaches the complex signature still types
 * as real. A real call itself takes builtin-real's `asinh` (ticket 1151).
 */
const ASINH_RULE = ([z]: Constraint[]): Constraint =>
  z && isPurelyReal(z)
    ? createConstraint(monotoneRange(z.real, Math.asinh, true), pointRange(0))
    : unboundedConstraint();

/** The complex elementary functions (ticket 0072). */
function createComplexFunctionOperations(): MultiTargetOperation[] {
  const powHelpers = wgslHelperClosure('cpow');
  return [
    complexFunction('exp', 'Exponential', 'e raised to the power z.', 'complex', cexp, {
      helper: 'cexp',
    }),
    complexFunction(
      'log',
      'Natural logarithm',
      'The principal natural logarithm of z: ln|z| + i·arg(z), with the branch cut on the negative real axis.',
      'complex',
      clog,
      { helper: 'clog' },
      CLOG_RULE
    ),
    complexFunction(
      'sqrt',
      'Square root',
      'The principal square root of z (real part ≥ 0), with the branch cut on the negative real axis.',
      'complex',
      csqrt,
      { helper: 'csqrt' },
      CSQRT_RULE
    ),
    {
      name: 'pow',
      fullName: 'Power',
      documentation:
        'z raised to the power w, exp(w·log z), on the principal branch of log; the branch cut is on the negative real axis.',
      signatures: [
        {
          argTypes: ['complex', 'complex'],
          returnType: 'complex',
          targets: {
            'js-runtime': {
              evaluate: (z: unknown, w: unknown) => cpow(asComplex(z), asComplex(w)),
            },
            wgsl: {
              codegen: (z: string, w: string) => ({ code: `cpow(${z}, ${w})` }),
              helpers: powHelpers,
              helperDependencies: wgslHelperDependencies(powHelpers),
            },
          },
        },
      ],
    },
    complexFunction('sin', 'Sine', 'The sine of z.', 'complex', csin, { helper: 'csin' }, SIN_RULE),
    complexFunction(
      'cos',
      'Cosine',
      'The cosine of z.',
      'complex',
      ccos,
      { helper: 'ccos' },
      COS_RULE
    ),
    complexFunction('tan', 'Tangent', 'The tangent of z.', 'complex', ctan, { helper: 'ctan' }),
    complexFunction('sinh', 'Hyperbolic sine', 'The hyperbolic sine of z.', 'complex', csinh, {
      helper: 'csinh',
    }),
    complexFunction('cosh', 'Hyperbolic cosine', 'The hyperbolic cosine of z.', 'complex', ccosh, {
      helper: 'ccosh',
    }),
    complexFunction(
      'tanh',
      'Hyperbolic tangent',
      'The hyperbolic tangent of z.',
      'complex',
      ctanh,
      { helper: 'ctanh' }
    ),
    // Inverses (ticket 1098): Kahan's branch cuts, as C99 Annex G.
    complexFunction(
      'asin',
      'Arc sine',
      'The principal arc sine of z, with branch cuts on the real axis outside [−1, 1]. A real argument has imaginary part +0, so asin(2) is π/2 + 1.317i (the upper side).',
      'complex',
      casin,
      { helper: 'casin' }
    ),
    complexFunction(
      'acos',
      'Arc cosine',
      'The principal arc cosine of z (real part in [0, π]), with branch cuts on the real axis outside [−1, 1]; acos(2) is −1.317i.',
      'complex',
      cacos,
      { helper: 'cacos' }
    ),
    complexFunction(
      'atan',
      'Arc tangent',
      'The principal arc tangent of z (real part in [−π/2, π/2]), with branch cuts on the imaginary axis outside [−i, i] and poles at ±i.',
      'complex',
      catan,
      { helper: 'catan' }
    ),
    complexFunction(
      'asinh',
      'Inverse hyperbolic sine',
      'The principal inverse hyperbolic sine of z (imaginary part in [−π/2, π/2]), with branch cuts on the imaginary axis outside [−i, i].',
      'complex',
      casinh,
      { helper: 'casinh' },
      ASINH_RULE
    ),
    complexFunction(
      'acosh',
      'Inverse hyperbolic cosine',
      'The principal inverse hyperbolic cosine of z (real part ≥ 0, imaginary part in [−π, π]), with the branch cut on the real axis left of 1.',
      'complex',
      cacosh,
      { helper: 'cacosh' }
    ),
    complexFunction(
      'atanh',
      'Inverse hyperbolic tangent',
      'The principal inverse hyperbolic tangent of z (imaginary part in [−π/2, π/2]), with branch cuts on the real axis outside [−1, 1] and poles at ±1.',
      'complex',
      catanh,
      { helper: 'catanh' }
    ),
    // Reciprocals and their inverses (`reciprocal.ts`, ticket 2799).
    complexFunction(
      'sec',
      'Secant',
      'The secant of z, 1 / cos(z), with poles at π/2 + kπ.',
      'complex',
      csec,
      { helper: 'csec' }
    ),
    complexFunction(
      'csc',
      'Cosecant',
      'The cosecant of z, 1 / sin(z), with poles at kπ.',
      'complex',
      ccsc,
      { helper: 'ccsc' }
    ),
    complexFunction(
      'cot',
      'Cotangent',
      'The cotangent of z, 1 / tan(z), with poles at kπ.',
      'complex',
      ccot,
      { helper: 'ccot' }
    ),
    complexFunction(
      'asec',
      'Arc secant',
      'The principal arc secant of z, acos(1/z), with the branch cut on the real axis between −1 and 1; asec(0.5) is 1.317i.',
      'complex',
      casec,
      { helper: 'casec' }
    ),
    complexFunction(
      'acsc',
      'Arc cosecant',
      'The principal arc cosecant of z, asin(1/z), with the branch cut on the real axis between −1 and 1.',
      'complex',
      cacsc,
      { helper: 'cacsc' }
    ),
    complexFunction(
      'acot',
      'Arc cotangent',
      'The principal arc cotangent of z, atan(1/z), with the branch cut on the imaginary axis between −i and i.',
      'complex',
      cacot,
      { helper: 'cacot' }
    ),
    complexFunction(
      'sech',
      'Hyperbolic secant',
      'The hyperbolic secant of z, 1 / cosh(z), with poles at i(π/2 + kπ).',
      'complex',
      csech,
      { helper: 'csech' }
    ),
    complexFunction(
      'csch',
      'Hyperbolic cosecant',
      'The hyperbolic cosecant of z, 1 / sinh(z), with poles at ikπ.',
      'complex',
      ccsch,
      { helper: 'ccsch' }
    ),
    complexFunction(
      'coth',
      'Hyperbolic cotangent',
      'The hyperbolic cotangent of z, 1 / tanh(z), with poles at ikπ.',
      'complex',
      ccoth,
      { helper: 'ccoth' }
    ),
    complexFunction(
      'asech',
      'Inverse hyperbolic secant',
      'The principal inverse hyperbolic secant of z, acosh(1/z), with branch cuts on the real axis left of 0 and right of 1.',
      'complex',
      casech,
      { helper: 'casech' }
    ),
    complexFunction(
      'acsch',
      'Inverse hyperbolic cosecant',
      'The principal inverse hyperbolic cosecant of z, asinh(1/z), with the branch cut on the imaginary axis between −i and i.',
      'complex',
      cacsch,
      { helper: 'cacsch' }
    ),
    complexFunction(
      'acoth',
      'Inverse hyperbolic cotangent',
      'The principal inverse hyperbolic cotangent of z, atanh(1/z), with the branch cut on the real axis between −1 and 1.',
      'complex',
      cacoth,
      { helper: 'cacoth' }
    ),
    complexFunction(
      'sinc',
      'Normalized sinc function',
      'sin(πz) / (πz), and 1 at 0.',
      'complex',
      csinc,
      { helper: 'csinc' }
    ),
    complexFunction(
      'abs',
      'Absolute value',
      'The modulus |z| of z, a real number.',
      'real',
      cabs,
      { helper: 'cabs' },
      ([z]) => modulusConstraint(z)
    ),
    complexFunction(
      'arg',
      'Argument',
      'The principal argument of z in (−π, π], a real number; the branch cut is on the negative real axis.',
      'real',
      carg,
      { helper: 'carg' },
      // atan2 gives −π for a −0 imaginary part, so both ends are closed.
      () => realConstraint(-Math.PI, true, Math.PI, true)
    ),
    complexFunction(
      'conj',
      'Complex conjugate',
      'The complex conjugate of z: the sign of its imaginary part flipped.',
      'complex',
      cconj,
      z => `(vec2<f32>(1.0, -1.0) * ${z})`
    ),
    complexFunction('re', 'Real part', 'The real part of z.', 'real', cre, z => `(${z}).x`),
    complexFunction(
      'im',
      'Imaginary part',
      'The imaginary part of z.',
      'real',
      cim,
      z => `(${z}).y`
    ),
  ];
}

const WIKIPEDIA = 'https://en.wikipedia.org/wiki/';

/**
 * Reference pages for the operations no other core library registers
 * (ticket 0265). The docs' function reference takes the first `url` a
 * name has, so builtin-real's MDN links win for `sin`, `exp`, ….
 */
const URLS: Record<string, string> = {
  add: WIKIPEDIA + 'Addition',
  subtract: WIKIPEDIA + 'Subtraction',
  multiply: WIKIPEDIA + 'Multiplication',
  divide: WIKIPEDIA + 'Division_(mathematics)',
  neg: WIKIPEDIA + 'Additive_inverse',
  inv: WIKIPEDIA + 'Multiplicative_inverse',
  arg: WIKIPEDIA + 'Argument_(complex_analysis)',
  conj: WIKIPEDIA + 'Complex_conjugate',
  re: WIKIPEDIA + 'Complex_number',
  im: WIKIPEDIA + 'Complex_number',
  // Only the extended library has a real signature of these (ticket 1098).
  asinh: WIKIPEDIA + 'Inverse_hyperbolic_functions',
  acosh: WIKIPEDIA + 'Inverse_hyperbolic_functions',
  atanh: WIKIPEDIA + 'Inverse_hyperbolic_functions',
};

/**
 * Bundle the complex operations as a `MultiTargetLibrary`.
 *
 * Registering this library with an `OperationRegistry` lights up
 * complex-aware codegen for `+`/`-`/`*`/`/` and reciprocals in all
 * supported targets (js-runtime, wgsl), and the complex elementary
 * functions on js-runtime and wgsl . `composeRegistry`
 * registers it; consumers that build their own `OperationRegistry`
 * can register it explicitly.
 */
export function createComplexLibrary(): MultiTargetLibrary {
  return {
    name: 'builtin-complex',
    version: '0.1.0',
    priority: 50,
    operations: withDerivatives(createComplexOperations(), BUILTIN_DERIVATIVES),
  };
}
