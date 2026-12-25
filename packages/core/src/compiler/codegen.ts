/**
 * The code of one operation over names and numbers (docs/compiler.md
 * §2.11): the arithmetic, comparisons, junctions and library calls that
 * `stage-codegen.ts` lowers each IR node to. The loop of a `sum`, a list,
 * the branches of an `if` and the temporaries are that file's own.
 */

import type { AST } from '../parser/ast.js';
import {
  OperationRegistry,
  type CompilationTarget,
  type Constraint,
  type NumericType,
  type SignatureMatch,
} from '@versiera/mathlib';
import {
  isCallExpressionNode,
  isComparisonNode,
  isIdentifierNode,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isProductNode,
  isSumNode,
  isValueNode,
  type CallExpressionNode,
  type ComparisonNode,
  type LogicalAndNode,
  type LogicalOrNode,
  type PowerNode,
  type ProductNode,
  type SumNode,
  type ValueNode,
} from '../parser/ast.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import { isBooleanValue, isComplexValue, isRealValue, isStringValue } from '../values/main.js';
import {
  getVariableConstraint,
  isImaginaryConstrained,
  isRealConstrained,
} from './constraint-helpers.js';
import { MissingEmitError } from './errors.js';

/** The targets a plan's stages are written for. */
export type CodeTarget = 'js-eval' | 'wgsl';

export interface CodeGenOptions {
  target: CodeTarget;
  registry: OperationRegistry;
  /** What is known of each name: one not known to be real is a pair on WGSL. */
  constraints?: ReadonlyMap<string, Constraint>;
}

export interface GeneratedCode {
  code: string;
  /** The WGSL functions it calls, and those they call, by name. */
  helpers: Map<string, string>;
}

interface CodeGenContext extends CodeGenOptions {
  helpers: Map<string, string>;
  /** The shader type of each node asked about so far (`getOperandShaderType`). */
  operandTypes: Map<AST, ShaderOperandType>;
}

export function codegen(ast: AST, options: CodeGenOptions): GeneratedCode {
  const helpers = new Map<string, string>();
  const code = generateNode(ast, { ...options, helpers, operandTypes: new Map() });
  return { code, helpers };
}

/**
 * Best-effort shader-side type for an AST node — `real` or `complex`,
 * with `unknown` reserved for cases we can't classify (in shader codegen
 * we then default to `real`, which preserves existing behavior).
 *
 * Used by the binary-op router to decide whether to dispatch through
 * the OperationRegistry (e.g. emit `cmul` instead of raw `*`).
 */
type ShaderOperandType = 'real' | 'complex' | 'unknown';

function getOperandShaderType(node: AST, context: CodeGenContext): ShaderOperandType {
  // A node's type is worked out once (ticket 2745). A product asks for each
  // factor's type twice (once to plan a real product, once more when there
  // is none), and every level of an expression asks about everything under
  // it: unremembered, `sin(1 - sin(1 - …))` n deep took 2ⁿ steps.
  if (isValueNode(node) || isIdentifierNode(node)) return operandShaderType(node, context);
  const known = context.operandTypes.get(node);
  if (known !== undefined) return known;
  const type = operandShaderType(node, context);
  context.operandTypes.set(node, type);
  return type;
}

function operandShaderType(node: AST, context: CodeGenContext): ShaderOperandType {
  // Literals: imaginary literals (3i) and complex literals (2+3i) both
  // serialize to vec2(re, im); imaginary uses ComplexValue(0, im).
  if (isValueNode(node)) {
    const v = node.value;
    if (isComplexValue(v)) {
      // ComplexValue(0, 0) is real-zero — but the parser produces this
      // shape only for purely imaginary or complex literals, so always
      // treat as complex.
      return 'complex';
    }
    if (isRealValue(v)) return 'real';
    return 'unknown';
  }

  if (isIdentifierNode(node)) {
    // Constraints: pure-real bounds → real; otherwise complex.
    const constraint = getVariableConstraint(node.name, context.constraints);
    if (constraint) return isRealConstrained(constraint) ? 'real' : 'complex';
    return 'unknown';
  }

  if (isSumNode(node)) {
    const types = node.terms.map(t => getOperandShaderType(t, context));
    if (types.some(t => t === 'complex')) return 'complex';
    if (types.every(t => t === 'real')) return 'real';
    return 'unknown';
  }
  if (isProductNode(node)) {
    if (planRealShaderProduct(node.factors, context) !== null) return 'real';
    const types = node.factors.map(f => getOperandShaderType(f, context));
    if (types.some(t => t === 'complex')) return 'complex';
    if (types.every(t => t === 'real')) return 'real';
    return 'unknown';
  }
  if (isPowerNode(node)) {
    // Result type of `a^b` follows the base in our codegen scope; the
    // parser doesn't produce fractional exponents that would change
    // this without explicit complex annotation. A complex exponent makes
    // the result complex (`2 ** z`).
    if (node.terms.slice(1).some(t => getOperandShaderType(t, context) === 'complex')) {
      return 'complex';
    }
    // A vec2 base proven purely imaginary or real can give a real power
    // (`x ** 2`, `x` imaginary), which `generatePower` emits as a scalar
    // (ticket 0251).
    const component = planComponentShaderPower(node, context);
    if (component !== null) return component.real ? 'real' : 'complex';
    return getOperandShaderType(node.terms[0], context);
  }
  if (isCallExpressionNode(node)) {
    const argTypes = node.args.map(a => getOperandShaderType(a, context));
    // A registered signature knows its return type: `abs(z)`, `arg(z)`,
    // `re(z)` and `im(z)` are real although their argument is complex.
    // The signature the analysis chose (ticket 0211) decides, when given.
    if (isIdentifierNode(node.callee) && node.dispatch) {
      const ret = context.registry.findSignatureMatch(node.callee.name, [...node.dispatch])
        ?.signature.returnType;
      if (ret === 'real' || ret === 'complex') return ret;
    }
    if (isIdentifierNode(node.callee) && argTypes.every(t => t !== 'unknown')) {
      const match = context.registry.findSignatureMatch(
        node.callee.name,
        argTypes as NumericType[]
      );
      const ret = match?.signature.returnType;
      if (ret === 'real' || ret === 'complex') return ret;
    }
    // Otherwise conservative: function with any complex arg yields complex
    // (matches `inferFunctionType` semantics).
    if (argTypes.some(t => t === 'complex')) return 'complex';
    if (argTypes.every(t => t === 'real')) return 'real';
    return 'unknown';
  }

  return 'unknown';
}

/** A real operand promoted to a complex one, on WGSL (on JS a library takes either). */
function coerceComplexCode(code: string, target: CodeTarget): string {
  return target === 'wgsl' ? `vec2<f32>(${code}, 0.0)` : code;
}

/** Declares the functions an implementation's code calls. */
function collectHelpers(impl: object, context: CodeGenContext): void {
  if (!('helpers' in impl) || !impl.helpers) return;
  for (const [name, body] of Object.entries(impl.helpers as Record<string, string>)) {
    if (!context.helpers.has(name)) context.helpers.set(name, body);
  }
}

interface ShaderOperand {
  code: string;
  type: ShaderOperandType;
}

/**
 * Pairwise-reduce a list of operands through a binary registry op,
 * returning the code and shader type of the result. Real signatures
 * emit the raw operator (ticket 0235), so a run of leading real
 * operands reduces to a real value before the first complex one is
 * met. Returns null when some pair has no signature, or no
 * implementation on this target (the caller then falls back to raw
 * operator emission).
 */
function tryEmitBinaryOp(
  opName: string,
  operands: ShaderOperand[],
  context: CodeGenContext
): ShaderOperand | null {
  if (operands.length < 2) return null;

  let resultCode = operands[0].code;
  let resultType: ShaderOperandType = operands[0].type;

  for (let i = 1; i < operands.length; i++) {
    const right = operands[i];
    const argTypes: NumericType[] = [
      (resultType === 'unknown' ? 'real' : resultType) as NumericType,
      (right.type === 'unknown' ? 'real' : right.type) as NumericType,
    ];
    const match = context.registry.findSignatureMatch(opName, argTypes);
    if (!match) return null;

    const impl = match.signature.targets[context.target];
    if (!impl || !('codegen' in impl) || typeof impl.codegen !== 'function') return null;

    const leftArg =
      match.coercions[0] === 'complex' ? coerceComplexCode(resultCode, context.target) : resultCode;
    const rightArg =
      match.coercions[1] === 'complex' ? coerceComplexCode(right.code, context.target) : right.code;

    const out = impl.codegen(leftArg, rightArg);
    const code = typeof out === 'string' ? out : out.code;

    collectHelpers(impl, context);

    resultCode = code;
    resultType = match.signature.returnType as ShaderOperandType;
  }

  return { code: resultCode, type: resultType };
}

/**
 * Reduce a product (numerators / denominators) through the registry.
 *
 * Steps:
 *   1. Pairwise-reduce the numerator factors with `multiply`. Empty
 *      numerator falls back to a complex `1` literal.
 *   2. If denominators exist, pairwise-reduce them too, then call
 *      `divide(numerator, denominator)`.
 *
 * Returns null if any registry lookup fails — caller falls back to the
 * raw `*`/`/` path. The caller is responsible for deciding whether to
 * call this (typically: shader targets with at least one complex
 * operand).
 */
function reduceShaderProduct(
  numerators: AST[],
  denominators: AST[],
  numTypes: ShaderOperandType[],
  denTypes: ShaderOperandType[],
  context: CodeGenContext
): string | null {
  const numOperands: ShaderOperand[] = numerators.map((n, i) => ({
    code: generateNode(n, context),
    type: numTypes[i],
  }));

  let numCode: string;
  let numType: ShaderOperandType;
  if (numOperands.length === 0) {
    numCode = 'vec2<f32>(1.0, 0.0)';
    numType = 'complex';
  } else if (numOperands.length === 1) {
    numCode = numOperands[0].code;
    numType = numOperands[0].type;
  } else {
    const reduced = tryEmitBinaryOp('multiply', numOperands, context);
    if (reduced === null) return null;
    numCode = reduced.code;
    numType = reduced.type;
  }

  if (denominators.length === 0) {
    return numCode;
  }

  const denOperands: ShaderOperand[] = denominators.map((d, i) => ({
    code: generateNode(d, context),
    type: denTypes[i],
  }));

  let denCode: string;
  let denType: ShaderOperandType;
  if (denOperands.length === 1) {
    denCode = denOperands[0].code;
    denType = denOperands[0].type;
  } else {
    const reduced = tryEmitBinaryOp('multiply', denOperands, context);
    if (reduced === null) return null;
    denCode = reduced.code;
    denType = reduced.type;
  }

  return (
    tryEmitBinaryOp(
      'divide',
      [
        { code: numCode, type: numType },
        { code: denCode, type: denType },
      ],
      context
    )?.code ?? null
  );
}

function tryEmitUnaryOp(
  opName: string,
  operand: ShaderOperand,
  context: CodeGenContext
): string | null {
  const argTypes: NumericType[] = [
    (operand.type === 'unknown' ? 'real' : operand.type) as NumericType,
  ];
  const match = context.registry.findSignatureMatch(opName, argTypes);
  if (!match) return null;

  const impl = match.signature.targets[context.target];
  if (!impl || !('codegen' in impl) || typeof impl.codegen !== 'function') return null;

  const arg =
    match.coercions[0] === 'complex'
      ? coerceComplexCode(operand.code, context.target)
      : operand.code;
  const out = impl.codegen(arg);
  const code = typeof out === 'string' ? out : out.code;

  collectHelpers(impl, context);

  return code;
}

/**
 * A number as a WGSL float literal. `String` already writes a
 * decimal point or an exponent for most values; an integer gets `.0`,
 * except one `String` writes with an exponent (`1e+37`), where an
 * appended `.0` is a syntax error (ticket 0478). WGSL has no literal for
 * a number past the largest `f32`, an infinity among them: it is that
 * `f32`, which is not drawn either (ticket 2828).
 */
export function shaderFloatLiteral(v: number): string {
  if (Math.abs(v) >= Number(NOT_DRAWN_WGSL)) return v < 0 ? `-${NOT_DRAWN_WGSL}` : NOT_DRAWN_WGSL;
  const s = String(v);
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

function generateNode(node: AST, context: CodeGenContext): string {
  if (isValueNode(node)) return generateLiteral(node, context);
  if (isIdentifierNode(node)) return node.name;
  if (isSumNode(node)) return generateSum(node, context);
  if (isProductNode(node)) return generateProduct(node, context);
  if (isPowerNode(node)) return generatePower(node, context);
  if (isCallExpressionNode(node)) return generateCall(node, context);
  if (isLogicalNotNode(node)) return `(!${generateNode(node.arg, context)})`;
  if (isLogicalAndNode(node) || isLogicalOrNode(node)) return generateJunction(node, context);
  if (isComparisonNode(node)) return generateComparison(node, context);
  // `stage-codegen.ts` writes every other node itself.
  throw new Error(`A ${node.type} is not one operation`);
}

/**
 * A base for JS's `**`: a negative literal is parenthesized, since
 * `-1 ** k` is a syntax error in JS (ticket 1011).
 */
function jsPowerBase(code: string): string {
  return code.startsWith('-') ? `(${code})` : code;
}

function generateLiteral({ value }: ValueNode, context: CodeGenContext): string {
  const wgsl = context.target === 'wgsl';
  if (isRealValue(value)) return wgsl ? shaderFloatLiteral(value.value) : String(value.value);
  if (isComplexValue(value)) {
    const { re, im } = value;
    if (wgsl) return `vec2(${shaderFloatLiteral(re)}, ${shaderFloatLiteral(im)})`;
    // The runtime's complex value, which `builtin-complex` takes (ticket 0274).
    return im === 0 ? String(re) : `({ re: ${re}, im: ${im} })`;
  }
  if (isBooleanValue(value)) return String(value.value);
  // D21: a literal is a number or a boolean; a string has no code.
  const kind = isStringValue(value) ? 'a string' : 'an unknown value type';
  throw new Error(`Cannot compile a literal of ${kind} to ${context.target}`);
}

/**
 * Generate code for a sum (addition/subtraction).
 *
 * Shader targets dispatch through the `OperationRegistry` when any
 * term carries a complex shader-type — the registry's `add` complex
 * signature handles the (real-coerced-to-vec2) + complex case via
 * coercion (`vec2<f32>(x, 0.0) + z`). All-real shader sums and the
 * non-shader targets keep the raw `(a + b + …)` emission.
 */
function generateSum(node: SumNode, context: CodeGenContext): string {
  const { terms } = node;

  if (terms.length === 0) {
    return context.target === 'wgsl' ? '0.0' : '0';
  }

  if (terms.length === 1) {
    return generateNode(terms[0], context);
  }

  const isShaderTarget = context.target === 'wgsl';
  if (isShaderTarget) {
    const termTypes = terms.map(t => getOperandShaderType(t, context));
    if (termTypes.some(t => t === 'complex')) {
      const operands: ShaderOperand[] = terms.map((t, i) => ({
        code: generateNode(t, context),
        type: termTypes[i],
      }));
      const result = tryEmitBinaryOp('add', operands, context);
      if (result !== null) return result.code;
    }
  }

  // Default: simple string concatenation with + operator
  const termCodes = terms.map(term => generateNode(term, context));

  return `(${termCodes.join(' + ')})`;
}

/**
 * A shader product that is real although some factor is a vec2 (ticket
 * 0120): a numeric coefficient (imaginary literals' parts and the sign of
 * their `i`s) times real scalars, real parts (`.x`) of vec2s proven real,
 * and imaginary parts (`.y`) of vec2s proven purely imaginary.
 */
interface RealShaderProduct {
  coefficient: number;
  factors: Array<{ part: 'value' | 'x' | 'y'; node: AST }>;
}

/**
 * When a shader product has a complex (vec2) factor but its value is
 * provably real, plan it as a real product of components, so `i * x` with
 * `x` imaginary emits `(-1.0 * x.y)` instead of `cmul(vec2(0.0, 1.0), x)`.
 *
 * Each vec2 factor must be proven purely imaginary or purely real by a
 * constraint: the name's own, or the one on the node (ticket 0120). An even number `k` of imaginary factors makes the product
 * real, `i^k = (-1)^(k/2)`. Returns null otherwise, and when no factor is a
 * vec2.
 */
function planRealShaderProduct(factors: AST[], context: CodeGenContext): RealShaderProduct | null {
  const plan: RealShaderProduct = { coefficient: 1, factors: [] };
  let anyComplex = false;
  let imaginaryCount = 0;
  for (const factor of factors) {
    if (isValueNode(factor) && isComplexValue(factor.value) && factor.value.re === 0) {
      anyComplex = true;
      imaginaryCount++;
      plan.coefficient *= factor.value.im;
      continue;
    }
    const type = getOperandShaderType(factor, context);
    if (type === 'real') {
      plan.factors.push({ part: 'value', node: factor });
      continue;
    }
    if (type !== 'complex') return null;
    anyComplex = true;
    const constraint = getNodeConstraint(factor, context);
    if (constraint === undefined) return null;
    if (isImaginaryConstrained(constraint)) {
      imaginaryCount++;
      plan.factors.push({ part: 'y', node: factor });
    } else if (isRealConstrained(constraint)) {
      plan.factors.push({ part: 'x', node: factor });
    } else {
      return null;
    }
  }
  if (!anyComplex || imaginaryCount % 2 !== 0) return null;
  if (imaginaryCount % 4 === 2) plan.coefficient = -plan.coefficient;
  return plan;
}

function emitRealShaderProduct(plan: RealShaderProduct, context: CodeGenContext): string {
  const codes = plan.factors.map(f => {
    const code = generateNode(f.node, context);
    return f.part === 'value' ? code : `${code}.${f.part}`;
  });
  const { coefficient } = plan;
  if (coefficient !== 1 || codes.length === 0) {
    codes.unshift(shaderFloatLiteral(coefficient));
  }
  return codes.length === 1 ? codes[0] : `(${codes.join(' * ')})`;
}

/**
 * Generate code for a product (multiplication/division).
 *
 * Detects division patterns (factors with exponent -1) and generates
 * cleaner division code. Shader targets dispatch through the
 * `OperationRegistry` when any factor (or denominator base) is complex
 * — pairwise reduces with `multiply`, then divides numerator by
 * denominator with `divide`. All-real and non-shader paths keep raw
 * `*`/`/` emission.
 */
function generateProduct(node: ProductNode, context: CodeGenContext): string {
  const { factors } = node;

  if (factors.length === 0) {
    return context.target === 'wgsl' ? '1.0' : '1';
  }

  if (factors.length === 1) {
    return generateNode(factors[0], context);
  }

  // Separate factors into numerators and denominators
  // A denominator is a Power node with exactly 2 terms where the exponent is -1
  const numerators: AST[] = [];
  const denominators: AST[] = [];

  for (const factor of factors) {
    if (isPowerNode(factor) && factor.terms.length === 2) {
      const exponent = factor.terms[1];
      if (isValueNode(exponent) && isRealValue(exponent.value) && exponent.value.value === -1) {
        // This is a division denominator (base**-1)
        denominators.push(factor.terms[0]);
        continue;
      }
    }
    // Regular factor (numerator)
    numerators.push(factor);
  }

  // Shader targets: route through registry when any operand is complex.
  const isShaderTarget = context.target === 'wgsl';
  if (isShaderTarget) {
    const realPlan = planRealShaderProduct(factors, context);
    if (realPlan !== null) return emitRealShaderProduct(realPlan, context);

    const numTypes = numerators.map(n => getOperandShaderType(n, context));
    const denTypes = denominators.map(d => getOperandShaderType(d, context));
    const anyComplex = numTypes.some(t => t === 'complex') || denTypes.some(t => t === 'complex');

    if (anyComplex) {
      const reduced = reduceShaderProduct(numerators, denominators, numTypes, denTypes, context);
      if (reduced !== null) return reduced;
    }
  }

  // If no denominators, use simple multiplication
  if (denominators.length === 0) {
    const factorCodes = factors.map(factor => generateNode(factor, context));

    return `(${factorCodes.join(' * ')})`;
  }

  // We have denominators - generate as division
  // Numerator: multiply all numerator factors (or 1 if none)
  let numeratorCode: string;
  if (numerators.length === 0) {
    numeratorCode = context.target === 'wgsl' ? '1.0' : '1';
  } else if (numerators.length === 1) {
    numeratorCode = generateNode(numerators[0], context);
  } else {
    const numCodes = numerators.map(n => generateNode(n, context));
    numeratorCode = `(${numCodes.join(' * ')})`;
  }

  // Denominator: multiply all denominator factors
  let denominatorCode: string;
  if (denominators.length === 1) {
    denominatorCode = generateNode(denominators[0], context);
  } else {
    const denCodes = denominators.map(d => generateNode(d, context));
    denominatorCode = `(${denCodes.join(' * ')})`;
  }

  return `(${numeratorCode} / ${denominatorCode})`;
}

/** What is known of a node: a name's own constraint, or what the node carries. */
function getNodeConstraint(node: AST, context: CodeGenContext): Constraint | undefined {
  if (isIdentifierNode(node)) return getVariableConstraint(node.name, context.constraints);
  return (node as { constraint?: Constraint }).constraint;
}

/** Largest |n| emitted as repeated multiplication; beyond it, `abs`/`sign`. */
const SHADER_REAL_POWER_MULTIPLY_MAX = 8;

/**
 * A real base to an integer power `n` in WGSL, defined for a negative
 * base (ticket 0249). Small `|n|` is repeated multiplication. Larger `|n|`
 * is the registry's `pow(real, real)` (WGSL `real_pow`, ticket 0304, which
 * keeps Math.pow's sign rules and is accurate where the built-in's
 * exp2(n·log2|x|) is not), or, without one, `pow(abs(x), n)` times
 * `sign(x)` when `n` is odd. A negative `n` is the reciprocal of the
 * positive power.
 */
function shaderRealIntegerPower(baseCode: string, n: number, context: CodeGenContext): string {
  if (n === 0) return '1.0';
  if (n === 1) return baseCode;
  const m = Math.abs(n);
  if (m > SHADER_REAL_POWER_MULTIPLY_MAX) {
    const viaRegistry = emitShaderRealPow(baseCode, shaderFloatLiteral(n), context);
    if (viaRegistry !== null) return viaRegistry;
  }
  let positive: string;
  if (m === 1) {
    positive = baseCode;
  } else if (m <= SHADER_REAL_POWER_MULTIPLY_MAX) {
    positive = `(${Array.from({ length: m }, () => baseCode).join(' * ')})`;
  } else {
    const magnitude = `pow(abs(${baseCode}), ${shaderFloatLiteral(m)})`;
    positive = m % 2 === 0 ? magnitude : `(sign(${baseCode}) * ${magnitude})`;
  }
  return n > 0 ? positive : `(1.0 / ${positive})`;
}

/**
 * `base ** exponent` for two real shader operands through the registry's
 * `pow(real, real)` (ticket 0304), declaring its helpers; `null` when the
 * registry has no shader emit for it.
 */
function emitShaderRealPow(base: string, exponent: string, context: CodeGenContext): string | null {
  const out = tryEmitBinaryOp(
    'pow',
    [
      { code: base, type: 'real' },
      { code: exponent, type: 'real' },
    ],
    context
  );
  return out !== null && out.type === 'real' ? out.code : null;
}

/**
 * An integer power of a shader vec2 that a constraint proves purely
 * imaginary or purely real (ticket 0251), planned as a real power of one
 * component: `(b·i)ⁿ = bⁿ·iⁿ`, and `iⁿ` cycles through 1, i, -1, -i with
 * `n mod 4`. `real` says the result is a scalar (`±(x.y)ⁿ`, even `n`, or a
 * real base); otherwise it is `vec2(0, ±(x.y)ⁿ)`.
 */
interface ComponentShaderPower {
  base: AST;
  part: 'x' | 'y';
  exponent: number;
  sign: 1 | -1;
  real: boolean;
}

function planComponentShaderPower(
  node: PowerNode,
  context: CodeGenContext
): ComponentShaderPower | null {
  if (node.terms.length !== 2) return null;
  const [base, exponentNode] = node.terms;
  if (!isValueNode(exponentNode) || !isRealValue(exponentNode.value)) return null;
  const n = exponentNode.value.value;
  // `x ** 0` and `x ** 1` keep their existing emission.
  if (!Number.isInteger(n) || n === 0 || n === 1) return null;
  if (getOperandShaderType(base, context) !== 'complex') return null;
  const constraint = getNodeConstraint(base, context);
  if (constraint === undefined) return null;
  if (isImaginaryConstrained(constraint)) {
    const k = ((n % 4) + 4) % 4;
    return { base, part: 'y', exponent: n, sign: k >= 2 ? -1 : 1, real: k % 2 === 0 };
  }
  if (isRealConstrained(constraint)) {
    return { base, part: 'x', exponent: n, sign: 1, real: true };
  }
  return null;
}

function emitComponentShaderPower(plan: ComponentShaderPower, context: CodeGenContext): string {
  const component = `${generateNode(plan.base, context)}.${plan.part}`;
  const magnitude = shaderRealIntegerPower(component, plan.exponent, context);
  const value = plan.sign === 1 ? magnitude : `(-1.0 * ${magnitude})`;
  if (plan.real) return value;
  return `vec2<f32>(0.0, ${value})`;
}

function generatePower(node: PowerNode, context: CodeGenContext): string {
  const { terms } = node;

  if (terms.length === 0) {
    return context.target === 'wgsl' ? '1.0' : '1';
  }

  if (terms.length === 1) {
    return generateNode(terms[0], context);
  }

  // Shader-target complex base with integer exponent: route through
  // the registry so we get cinv/cmul instead of vec2 raw `/` and `*`.
  // Restricted to small integer exponents — fractional exponents on a
  // complex base aren't yet supported here (would require complex `pow`
  // in the registry).
  const isShaderTarget = context.target === 'wgsl';
  if (isShaderTarget && terms.length === 2) {
    const component = planComponentShaderPower(node, context);
    if (component !== null) return emitComponentShaderPower(component, context);

    const base = terms[0];
    const exponentNode = terms[1];
    const baseType = getOperandShaderType(base, context);

    if (
      baseType === 'complex' &&
      isValueNode(exponentNode) &&
      isRealValue(exponentNode.value) &&
      Number.isInteger(exponentNode.value.value)
    ) {
      const expValue = exponentNode.value.value;
      const one = 'vec2<f32>(1.0, 0.0)';

      if (expValue === 0) return one;
      if (expValue === 1) return generateNode(base, context);

      const baseCode = generateNode(base, context);
      const baseOperand: ShaderOperand = { code: baseCode, type: 'complex' };

      if (expValue === -1) {
        const result = tryEmitUnaryOp('inv', baseOperand, context);
        if (result !== null) return result;
      } else if (Math.abs(expValue) >= 2 && Math.abs(expValue) <= 8) {
        // Repeated multiplication; for negative exp wrap with `inv`.
        const n = Math.abs(expValue);
        const factors: ShaderOperand[] = Array.from({ length: n }, () => ({
          code: baseCode,
          type: 'complex',
        }));
        const product = tryEmitBinaryOp('multiply', factors, context);
        if (product !== null) {
          if (expValue > 0) return product.code;
          const inverted = tryEmitUnaryOp('inv', product, context);
          if (inverted !== null) return inverted;
        }
      }
      // Fall through if registry path failed; raw `pow(z, n.0)` would be
      // wrong on vec2, so a runtime error in shader compile is expected
      // and easier to debug than silent miscompilation.
    }

    // Any other power with a complex base or exponent is the principal
    // complex power, `pow(complex, complex)` (`cpow`, ticket 0072).
    const exponentType = getOperandShaderType(exponentNode, context);
    if (baseType === 'complex' || exponentType === 'complex') {
      const result = tryEmitBinaryOp(
        'pow',
        [
          { code: generateNode(base, context), type: baseType },
          { code: generateNode(exponentNode, context), type: exponentType },
        ],
        context
      );
      if (result !== null) return result.code;
    }

    // Real base, integer exponent: shader `pow(e1, e2)` is
    // `exp2(e2 * log2(e1))`, undefined for `e1 < 0` even when `e2` is an
    // integer (ticket 0249). Emit it without `pow` so a negative base
    // (a real slider uniform, say) gives `x²`, not NaN.
    if (
      baseType !== 'complex' &&
      isValueNode(exponentNode) &&
      isRealValue(exponentNode.value) &&
      Number.isInteger(exponentNode.value.value)
    ) {
      return shaderRealIntegerPower(generateNode(base, context), exponentNode.value.value, context);
    }
  }

  const wgsl = context.target === 'wgsl';
  const one = wgsl ? '1.0' : '1';
  // `x ** -n` is `1 / x ** n`.
  if (terms.length === 2) {
    const [base, exponentNode] = terms;
    if (isValueNode(exponentNode) && isRealValue(exponentNode.value)) {
      const n = -exponentNode.value.value;
      if (n > 0) {
        const code = generateNode(base, context);
        if (n === 1) return `(${one} / ${code})`;
        return wgsl
          ? `(${one} / pow(${code}, ${shaderFloatLiteral(n)}))`
          : `(${one} / (${jsPowerBase(code)} ** ${n}))`;
      }
    }
  }

  // Power is right-associative: a**b**c = a**(b**c).
  let result = generateNode(terms[terms.length - 1], context);
  for (let i = terms.length - 2; i >= 0; i--) {
    const base = generateNode(terms[i], context);
    const exponentNode = terms[i + 1];
    if (isValueNode(exponentNode) && isRealValue(exponentNode.value)) {
      const n = exponentNode.value.value;
      if (n === 0 || n === 1) {
        result = n === 0 ? one : base;
        continue;
      }
    }
    if (!wgsl) {
      result = `(${jsPowerBase(base)} ** ${result})`;
      continue;
    }
    // A real base and exponent (a slider, say): the registry's `pow`,
    // which a negative base with an integer exponent does not turn into
    // NaN (ticket 0304). The raw built-in only if it has no emit.
    const real =
      getOperandShaderType(terms[i], context) !== 'complex' &&
      (i < terms.length - 2 || getOperandShaderType(exponentNode, context) !== 'complex');
    result = (real ? emitShaderRealPow(base, result, context) : null) ?? `pow(${base}, ${result})`;
  }
  return result;
}

/**
 * The signature with argument types `dispatch`, matched to operands of
 * types `operands`: each real operand at a complex position is promoted
 * (`coercions[i]` is `complex`). Null when no signature has those types.
 */
function chosenMatch(
  registry: OperationRegistry,
  name: string,
  dispatch: readonly NumericType[],
  operands: readonly string[]
): SignatureMatch | null {
  const found = registry.findSignatureMatch(name, [...dispatch]);
  if (!found) return null;
  return {
    signature: found.signature,
    coercions: found.signature.argTypes.map((t, i) =>
      t === 'complex' && operands[i] !== 'complex' ? 'complex' : null
    ),
    cost: found.cost,
  };
}

/**
 * A library call. A call with no implementation on the target, or with an
 * argument count no signature takes, is a `MissingEmitError` (D4): emitted
 * by name, the first would not resolve and the second would lose arguments.
 */
function generateCall(node: CallExpressionNode, context: CodeGenContext): string {
  const { callee, args } = node;
  if (!isIdentifierNode(callee)) throw new Error('Only identifier callees are supported');
  const funcName = callee.name;
  const argCodes = args.map(arg => generateNode(arg, context));

  // The library's own implementation for the target decides the code, and
  // declares the functions it calls.
  //
  // Shader targets look up by signature: a vec2 complex argument must not
  // bind to a real overload's emit (`sin(z)` on a vec2 is component-wise
  // sine, not complex sine). Operands codegen can't classify are treated
  // as real, matching the binary-op router. Other targets look up by name.
  const registry = context.registry;
  const isShaderTarget = context.target === 'wgsl';
  if (registry.hasOperation(funcName)) {
    const arities = registry.getArities(funcName);
    if (!registry.acceptsArity(funcName, args.length)) {
      throw new MissingEmitError({
        operation: funcName,
        argTypes: args.map(a => getOperandShaderType(a, context)),
        target: context.target,
        reason: 'wrong-arity',
        availableTargets: registry.getAvailableTargets(funcName),
        expectedArities: arities,
        variadicArity: registry.getVariadicArity(funcName),
      });
    }
  }

  const operandTypes = args.map(a =>
    getOperandShaderType(a, context) === 'complex' ? 'complex' : 'real'
  );
  // The analysis chose the signature (ticket 0211): a real operand it
  // computes over ℂ is promoted, as `findSignatureMatch` would promote it.
  const chosen = node.dispatch
    ? chosenMatch(registry, funcName, node.dispatch, operandTypes)
    : null;
  const argTypes = isShaderTarget ? operandTypes : null;
  const match = argTypes ? (chosen ?? registry.findSignatureMatch(funcName, argTypes)) : null;
  const signature = match?.signature ?? null;
  const registryImpl = argTypes
    ? (signature?.targets[context.target] ?? null)
    : registry.getAnyTargetImpl(funcName, context.target);
  if (registryImpl && 'codegen' in registryImpl && typeof registryImpl.codegen === 'function') {
    // Real arguments promoted to a complex signature are wrapped as vec2.
    const emitArgs = argCodes.map((code, i) =>
      match?.coercions[i] === 'complex' ? coerceComplexCode(code, context.target) : code
    );
    const result = registryImpl.codegen(...emitArgs);
    // Whether the emit returns a string or `{ code }` (ticket 0288).
    collectHelpers(registryImpl, context);
    if (typeof result === 'string') return result;
    if (result && typeof result === 'object' && 'code' in result) {
      return result.code;
    }
  }

  // JS targets emit calls by name, and the by-name runtime binding is the
  // first signature with a `js-runtime` impl (the real one when
  // `builtin-real` is registered). Pick the signature from the argument
  // types, as the shader targets do, and when it is not the by-name one
  // call that signature's own binding (`sin$complex(z)`) (ticket 0219).
  // An argument of unknown type (a library constant)
  // is real (D21), so a library that lists `f(complex)` before `f(real)`
  // still gets `f$real(x)` (ticket 0291).
  if (!isShaderTarget) {
    const jsArgTypes = chosen ? [...chosen.signature.argTypes] : operandTypes;
    const jsSignature = registry.findSignatureMatch(funcName, jsArgTypes)?.signature;
    const jsImpl = jsSignature?.targets['js-runtime'];
    const byName = registry.getAnyTargetImpl(funcName, 'js-runtime');
    if (jsSignature && jsImpl && (jsArgTypes.includes('complex') || jsImpl !== byName)) {
      const bindingName = OperationRegistry.bindingNameOf(funcName, jsSignature);
      return `${bindingName}(${argCodes.join(', ')})`;
    }
    if (jsArgTypes.includes('complex') && !jsImpl) {
      // Emitted by name, the call would bind the real implementation and
      // give NaN. Fail as the shader targets do (ticket 0233).
      if (registry.hasOperation(funcName)) {
        throw new MissingEmitError({
          operation: funcName,
          argTypes: jsArgTypes,
          target: context.target,
          reason: jsSignature ? 'no-target-impl' : 'no-signature',
          availableTargets: jsSignature
            ? (Object.keys(jsSignature.targets) as CompilationTarget[])
            : registry.getAvailableTargets(funcName),
        });
      }
    }
  }

  // D4: shader targets and the JS targets need a registry implementation
  // for every call. A missing one fails here, loudly, rather than emitting a
  // name the GPU (or the runtime bindings) will not resolve. js-eval emits
  // calls by name and resolves them through `runtimeBindings()`, so a
  // `js-runtime` implementation is what it needs.
  const hasImpl =
    registryImpl !== null ||
    (!isShaderTarget && registry.getAnyTargetImpl(funcName, 'js-runtime') !== null);
  if (!hasImpl) {
    const registered = registry.hasOperation(funcName);
    const reason = !registered
      ? 'not-registered'
      : argTypes && signature === null
        ? 'no-signature'
        : 'no-target-impl';
    throw new MissingEmitError({
      operation: funcName,
      argTypes: argTypes ?? args.map(a => getOperandShaderType(a, context)),
      target: context.target,
      reason,
      availableTargets:
        argTypes && signature
          ? (Object.keys(signature.targets) as CompilationTarget[])
          : registry.getAvailableTargets(funcName),
    });
  }

  // By name: `runtimeBindings()` has the function.
  return `${funcName}(${argCodes.join(', ')})`;
}

/** `&&` or `||` (ticket 0207): JS and WGSL share the operators, and the value is a boolean. */
function generateJunction(node: LogicalAndNode | LogicalOrNode, context: CodeGenContext): string {
  const and = isLogicalAndNode(node);
  if (node.terms.length === 0) return String(and);
  const codes = node.terms.map(term => generateNode(term, context));
  return codes.length === 1 ? codes[0] : `(${codes.join(and ? ' && ' : ' || ')})`;
}

function generateComparison(node: ComparisonNode, context: CodeGenContext): string {
  const [left, right] = [node.left, node.right].map(side => generateNode(side, context));
  return `(${left} ${node.operator} ${right})`;
}
