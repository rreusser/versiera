/**
 * CAS Simplification
 *
 * Performs mathematical simplification on normalized ASTs:
 * - Constant folding (5+4 → 9)
 * - Common subexpression detection
 * - Algebraic simplification
 * - Type inference
 *
 * Every rewrite is declared in `rewrites.ts` with the number systems it
 * holds in, and is applied only when `allows` says it holds in the
 * context's system (ADR D30 §2, ticket 0220).
 *
 * The conditional `if(…)` is a call (D45 B1): its arguments are folded on
 * their own and B6's rewrites apply (`conditional.ts`). A rule that drops
 * or cancels a term does not fire on a term that may have no value
 * (`mayHaveNoValue`, D45 B6, ticket 1063).
 */

import type {
  AST,
  SumNode,
  ProductNode,
  PowerNode,
  LogicalNotNode,
  LogicalAndNode as LogicalAndNodeType,
  LogicalOrNode as LogicalOrNodeType,
  ComparisonNode as ComparisonNodeType,
  CallExpressionNode,
  AssignmentExpressionNode,
  FunctionDefinitionNode,
} from '../parser/main.js';
import type { Hash } from '../parser/main.js';
import {
  isRangeNode,
  createBooleanNode,
  createNumericNode,
  getRealComponent,
  getImagComponent,
  isNumericValue,
  ExpressionStatementNode as ExpressionStatement,
  SumNode as Sum,
  ProductNode as Product,
  PowerNode as Power,
  isValueNode,
  isProductNode,
  isPowerNode,
  isCallExpressionNode,
  IdentifierNode as Identifier,
  AssignmentExpressionNode as AssignmentExpression,
  LogicalNotNode as LogicalNot,
  LogicalAndNode as LogicalAnd,
  LogicalOrNode as LogicalOr,
  ComparisonNode as Comparison,
  CallExpressionNode as CallExpression,
  ArrayExpressionNode as ArrayExpression,
  FunctionDefinitionNode as FunctionDefinition,
  BindingNode as Binding,
  FiniteSetNode as FiniteSet,
  RangeNode as Range,
  SetBuilderNode as SetBuilder,
  ReduceNode as Reduce,
  TupleNode as Tuple,
  IndexNode,
  DestructureNode,
} from '../parser/main.js';
import { isBooleanValue } from '../values/main.js';

import type { CASContext } from './context.js';
import { withoutVariables } from './context.js';
import { inferNodeType, refineTypeViaConstraint } from './type-inference.js';
import { inferNodeConstraint } from './constraint-inference.js';
import { evalAdd, evalCall, evalMultiply, evalPower } from './runtime-operations.js';
import { allows, numbersOf } from './rewrites.js';
import { foldConditional, isConditionalCall, mayHaveNoValue } from './conditional.js';
import { mayHaveGap } from './undefined.js';
import { type Constraint, isPurelyReal } from '@versiera/mathlib';
import { isRealSample } from '../values/realness.js';

/**
 * Each pass's results by context, then by input node (ticket 0961).
 * `foldConstants` is a function of its node and context, so a node shared
 * by several parents (a DAG: an inlined argument read three times) is
 * folded once and its result shared too. Without it, a composed
 * definition's tree was walked, and rebuilt, once per path to each node:
 * exponentially in the depth of composition. Set for one `simplify` call,
 * or the caller's (`FoldMemo`).
 */
let foldMemo: FoldMemo | undefined;

/**
 * Folded nodes kept from one `simplify` call to the next. A caller that
 * simplifies many trees which share nodes (the pipeline's CAS pass: n
 * drawings that each read a chain of named points) passes the same memo
 * and the same context each time, and a shared node is folded once for
 * them all. The context's constraints must not change for a name a kept
 * node reads.
 */
export type FoldMemo = WeakMap<CASContext, WeakMap<AST, AST>>;

/**
 * Main simplification function
 * Performs iterative constant folding and algebraic simplification
 */
export function simplify(ast: AST, context: CASContext, kept?: FoldMemo): AST {
  const outer = foldMemo;
  foldMemo = kept ?? new WeakMap();
  try {
    let simplified: AST = ast;

    // Iterate until no more changes. A pass is a function of the tree's
    // structure, so an unchanged structural hash is a fixed point; it is
    // linear in a shared tree's nodes, where `JSON.stringify` printed
    // every path (ticket 0961).
    let changed = true;
    let iterations = 0;
    const maxIterations = 10;

    while (changed && iterations < maxIterations) {
      const before = simplified.hash;
      simplified = foldConstants(simplified, context);
      changed = simplified.hash !== before;
      iterations++;
    }

    return simplified as AST;
  } finally {
    foldMemo = outer;
  }
}

/**
 * Perform constant folding on a node
 */
function foldConstants(node: AST, context: CASContext): AST {
  let memo = foldMemo?.get(context);
  if (foldMemo && !memo) foldMemo.set(context, (memo = new WeakMap()));
  const hit = memo?.get(node);
  if (hit) return hit;
  const result = foldNode(node, context);
  memo?.set(node, result);
  return result;
}

function foldNode(node: AST, context: CASContext): AST {
  // First, recursively fold children
  const folded = foldChildren(node, context);

  // Then try to fold this node
  let result: AST;
  switch (folded.type) {
    case 'LogicalNot':
      result = allows(context, 'fold-logic')
        ? foldLogicalNot(folded as LogicalNotNode, context)
        : folded;
      break;
    case 'LogicalAnd':
    case 'LogicalOr':
      result = allows(context, 'fold-logic')
        ? foldLogicalJunction(folded as LogicalAndNodeType | LogicalOrNodeType)
        : folded;
      break;
    case 'Comparison':
      result = allows(context, 'fold-comparison')
        ? foldComparison(folded as ComparisonNodeType)
        : folded;
      break;
    case 'Sum':
      result = foldSum(folded as SumNode, context);
      break;
    case 'Product':
      result = foldProduct(folded as ProductNode, context);
      break;
    case 'Power':
      result = foldPower(folded as PowerNode, context);
      break;
    case 'CallExpression':
      result = foldCallExpression(folded as CallExpressionNode, context);
      break;
    default:
      result = folded;
      break;
  }

  // Infer and attach constraint information first, so it can refine the
  // type below. (Both reads only consult already-folded children, so the
  // order between them is free.)
  const constraint = inferNodeConstraint(result, context);
  result.constraint = constraint;

  // Infer the (conservative) type, then narrow it when the constraint
  // proves something tighter — e.g. `x ** 2` infers `complex` but the
  // constraint proves `≥ 0`, so the type refines to `real`. See
  // docs/decisions.md D6.
  const type = refineTypeViaConstraint(inferNodeType(result, context.registry), constraint);
  result.numericType = type;

  // Note: hash is computed automatically in the node constructor

  return result;
}

/**
 * Recursively fold all children of a node
 * Note: We exclude 'hash' from the spread to avoid stale hashes
 */
function foldChildren(node: AST, context: CASContext): AST {
  switch (node.type) {
    case 'ExpressionStatement':
      return new ExpressionStatement(foldConstants(node.expression, context));

    case 'AssignmentExpression':
      return new AssignmentExpression(
        node.left,
        foldConstants((node as AssignmentExpressionNode).right, context),
        node.operator
      );

    case 'Sum':
      return new Sum(node.terms.map(t => foldConstants(t, context)));

    case 'Product':
      return new Product(node.factors.map(f => foldConstants(f, context)));

    case 'Power':
      return new Power(node.terms.map(t => foldConstants(t, context)));

    case 'LogicalNot':
      return new LogicalNot(foldConstants(node.arg, context));

    case 'LogicalAnd':
      return new LogicalAnd(
        node.terms.map(t => foldConstants(t, context)),
        (node as LogicalAndNodeType).chain
      );

    case 'LogicalOr':
      return new LogicalOr(node.terms.map(t => foldConstants(t, context)));

    // The sides of a comparison are ordinary expressions (ticket 0575).
    case 'Comparison':
      return new Comparison(
        node.operator,
        foldConstants(node.left, context),
        foldConstants(node.right, context)
      );

    case 'CallExpression':
      return new CallExpression(
        node.callee,
        node.args.map(a => foldConstants(a, context))
      );

    case 'ArrayExpression':
      return new ArrayExpression(node.elements.map((e: AST) => foldConstants(e, context)));

    case 'FunctionDefinition':
      return new FunctionDefinition(
        (node as FunctionDefinitionNode).name,
        (node as FunctionDefinitionNode).params,
        foldConstants((node as FunctionDefinitionNode).body, context)
      );

    // Tuples and collections (ticket 0384): each component is an ordinary expression.
    case 'Tuple':
      return new Tuple(node.elements.map(e => foldConstants(e, context)));
    case 'Destructure':
      return new DestructureNode(node.pattern, foldConstants(node.right, context));
    case 'Index':
      return new IndexNode(foldConstants(node.object, context), foldConstants(node.index, context));

    case 'FiniteSet':
      return new FiniteSet(node.elements.map(e => foldConstants(e, context)));

    case 'Range':
      return foldRange(node, context);

    case 'SetBuilder':
      // A comprehension with clauses (ticket 1344) is kept as written.
      if (node.clauses) return node;
      // The ranges are outside the set; the element sees the bindings'
      // names as free symbols, so an outer constraint on the same name
      // does not apply inside. Names and order are kept (the hash).
      return new SetBuilder(
        foldConstants(node.element, withoutVariables(context, node.bindings)),
        node.bindings.map(
          b =>
            new Binding(
              b.variable,
              isRangeNode(b.domain)
                ? foldRange(b.domain, context)
                : foldConstants(b.domain, context),
              b.interval
            )
        ),
        node.ordered
      );

    case 'Reduce':
      if (node.clauses) return node;
      // Opaque (docs/compiler.md §2.12). The body is simplified with `k` a free symbol, the
      // range folded; nothing is expanded, reordered or factored across it.
      return new Reduce(
        node.operator,
        foldConstants(node.body, withoutVariables(context, [node.binding])),
        new Binding(
          node.binding.variable,
          isRangeNode(node.binding.domain)
            ? foldRange(node.binding.domain, context)
            : foldConstants(node.binding.domain, context)
        )
      );

    default:
      return node;
  }
}

/** A range with its ends and step folded. */
function foldRange(node: Range, context: CASContext): Range {
  const fold = (e: AST) => foldConstants(e, context);
  return new Range(fold(node.start), fold(node.end), node.step && fold(node.step));
}

/**
 * Fold logical NOT operations
 */
function foldLogicalNot(node: LogicalNotNode, _context: CASContext): AST {
  if (isValueNode(node.arg) && isBooleanValue(node.arg.value)) {
    return createBooleanNode(!node.arg.value.value);
  }
  return node;
}

/**
 * Fold `&&` / `||` whose terms are all boolean literals (ticket 0207).
 * Anything else is left as written: dropping a literal term would change
 * the result's type when the other terms are numbers.
 */
function foldLogicalJunction(node: LogicalAndNodeType | LogicalOrNodeType): AST {
  const values: boolean[] = [];
  for (const term of node.terms) {
    if (!isValueNode(term) || !isBooleanValue(term.value)) return node;
    values.push(term.value.value);
  }
  return createBooleanNode(
    node.type === 'LogicalAnd' ? values.every(Boolean) : values.some(Boolean)
  );
}

/**
 * Fold a comparison of two numeric literals to a boolean (ticket 0575),
 * as the compiled comparison computes it. An ordering (`<`, `<=`, `>`,
 * `>=`) with a side that is not real is false, as IEEE `NaN` comparisons
 * are (D36 M5); `==` and `!=` compare both parts (D21). An equation
 * (`=`) is a relation to draw, not a comparison to fold, and is left as
 * written.
 */
function foldComparison(node: ComparisonNodeType): AST {
  const { operator, left, right } = node;
  if (operator === '=' || !isNumericValue(left) || !isNumericValue(right)) return node;
  const [lr, li, rr, ri] = [
    getRealComponent(left),
    getImagComponent(left),
    getRealComponent(right),
    getImagComponent(right),
  ];
  if (operator === '==') return createBooleanNode(lr === rr && li === ri);
  if (operator === '!=') return createBooleanNode(!(lr === rr && li === ri));
  // Rounding noise in the imaginary part is real, as a drawing reads it.
  const real = (re: number, im: number) => im === 0 || isRealSample(re, im);
  if (!real(lr, li) || !real(rr, ri)) return createBooleanNode(false);
  const value =
    operator === '<'
      ? lr < rr
      : operator === '<='
        ? lr <= rr
        : operator === '>'
          ? lr > rr
          : lr >= rr;
  return createBooleanNode(value);
}

/**
 * Extract coefficient and base from a term
 * Returns { coefficient, base, baseHash }
 * - For literals: coefficient is the value, base is null
 * - For `c * x`: coefficient is c, base is x
 * - For `x`: coefficient is 1, base is x
 * - For `Product([-1, x])`: coefficient is -1, base is x (negation)
 * - For `Product([-c, x])`: coefficient is -c, base is x
 */
function extractCoefficientAndBase(
  term: AST,
  _context: CASContext
): {
  coefficient: number;
  base: AST | null;
  baseHash: Hash;
} {
  // Handle numeric literals
  if (isNumericValue(term)) {
    const real = getRealComponent(term);
    const imag = getImagComponent(term);
    if (imag === 0) {
      // Pure real
      return { coefficient: real, base: null, baseHash: 'float' as Hash };
    } else if (real === 0) {
      // Pure imaginary
      return { coefficient: imag, base: null, baseHash: 'imag' as Hash };
    }
    // Complex literal - treat as non-simplifiable
    return { coefficient: 1, base: term, baseHash: term.hash };
  }

  // Handle products: look for a numeric literal coefficient
  if (isProductNode(term)) {
    const factors = term.factors;
    // Check if first factor is a numeric literal (coefficient)
    if (factors.length >= 2 && isNumericValue(factors[0]) && getImagComponent(factors[0]) === 0) {
      const coeff = getRealComponent(factors[0]);
      // Base is the product of remaining factors
      const baseFactors = factors.slice(1);
      if (baseFactors.length === 1) {
        const base = baseFactors[0];
        return { coefficient: coeff, base, baseHash: base.hash };
      } else {
        const base = new Product(baseFactors);
        return { coefficient: coeff, base, baseHash: unorderedHash(baseFactors) };
      }
    }
    return { coefficient: 1, base: term, baseHash: unorderedHash(factors) };
  }

  // Default: coefficient is 1, base is the term itself
  return { coefficient: 1, base: term, baseHash: term.hash };
}

/**
 * A product's factors as a key that does not depend on their order
 * (ticket 2746): `2 * (x + 1) * x` and `3 * x * (x + 1)` are like terms.
 * The term kept is the first as written.
 */
function unorderedHash(factors: readonly AST[]): Hash {
  return `*${factors
    .map(f => f.hash)
    .sort()
    .join('*')}` as Hash;
}

/**
 * Fold Sum operations - combines literals, repeated terms, and terms with coefficients
 */
function foldSum(node: SumNode, context: CASContext): AST {
  if (!allows(context, 'combine-like-terms') || !allows(context, 'fold-literal-arithmetic')) {
    return node;
  }
  // Pre-pass: accumulate true complex literals (both re and im non-zero) directly.
  // extractCoefficientAndBase buckets them by their own hash, so two distinct complex
  // literals would never combine. Pure-real / pure-imag terms still flow through the
  // map's 'float' / 'imag' buckets below; we merge the two literal pools at emit time.
  let complexRealSum = 0;
  let complexImagSum = 0;
  const terms: AST[] = [];
  for (const term of node.terms) {
    if (isNumericValue(term)) {
      const re = getRealComponent(term);
      const im = getImagComponent(term);
      if (re !== 0 && im !== 0) {
        complexRealSum += re;
        complexImagSum += im;
        continue;
      }
    }
    terms.push(term);
  }

  // Group terms by their base, tracking total coefficient for each base
  const coefficientMap = new Map<Hash, { coefficient: number; base: AST | null; terms: AST[] }>();

  for (const term of terms) {
    const { coefficient, base, baseHash } = extractCoefficientAndBase(term, context);

    if (coefficientMap.has(baseHash)) {
      const existing = coefficientMap.get(baseHash)!;
      existing.terms.push(term);
      const leftNode = createNumericNode(existing.coefficient);
      const rightNode = createNumericNode(coefficient);
      const sum = evalAdd(leftNode, rightNode, context.registry, numbersOf(context));
      existing.coefficient =
        sum && isNumericValue(sum) ? getRealComponent(sum) : existing.coefficient + coefficient;
    } else {
      coefficientMap.set(baseHash, { coefficient, base, terms: [term] });
    }
  }

  // Build folded terms - literals first, then other terms
  const foldedTerms: AST[] = [];
  let realSum = complexRealSum;
  let imagSum = complexImagSum;

  // Extract literal sums first
  if (coefficientMap.has('float' as Hash)) {
    realSum += coefficientMap.get('float' as Hash)!.coefficient;
  }
  if (coefficientMap.has('imag' as Hash)) {
    imagSum += coefficientMap.get('imag' as Hash)!.coefficient;
  }

  // Add literal sums at the beginning
  if (realSum !== 0 && imagSum !== 0) {
    foldedTerms.push(createNumericNode(realSum, imagSum));
  } else if (realSum !== 0) {
    foldedTerms.push(createNumericNode(realSum));
  }
  if (imagSum !== 0 && realSum === 0) {
    foldedTerms.push(createNumericNode(0, imagSum));
  }

  // Add other terms
  for (const { coefficient, base, terms: written } of coefficientMap.values()) {
    if (base === null) {
      // Skip literals (already added above)
      continue;
    }

    // Skip terms that cancel out, unless they may have no value (D45 B6):
    // `u − u` keeps its gap, so the terms stay as written. Where `u` may be
    // undefined on an interval, `0 * u` is undefined there and 0 elsewhere.
    if (coefficient === 0) {
      if (mayHaveNoValue(base, context)) foldedTerms.push(...written);
      else if (mayHaveGap(base, context)) foldedTerms.push(zeroTimes(base));
      continue;
    }

    // Build term with coefficient
    if (coefficient === 1) {
      foldedTerms.push(base);
    } else {
      // Create product with coefficient (handles -1 as well)
      foldedTerms.push(scaled(coefficient, base));
    }
  }

  // Special case: if only literals, make sure we return something
  if (foldedTerms.length === 0) {
    return createNumericNode(0);
  }

  if (foldedTerms.length === 1) {
    return foldedTerms[0];
  }

  return new Sum(foldedTerms);
}

/** `0 * u`: 0 where `u` is a number, undefined where it is not (ticket 2591). */
function zeroTimes(u: AST): AST {
  return scaled(0, u);
}

/** `c * u`, one product where `u` is one: a product never holds another. */
function scaled(c: number, u: AST): AST {
  return new Product([createNumericNode(c), ...(isProductNode(u) ? u.factors : [u])]);
}

/**
 * Fold Product operations - combines literals and repeated factors
 */
function foldProduct(node: ProductNode, context: CASContext): AST {
  if (!allows(context, 'fold-literal-arithmetic')) return node;
  const factors = node.factors;

  // Accumulate every literal factor through evalMultiply. Pure-real,
  // pure-imaginary, and general-complex literals all flow through the
  // same multiply dispatch — no separate real / imag / complex buckets,
  // no manual i² = -1 special cases. The context registry's multiply per
  // type pair is the single source of truth.
  let literal: AST | null = null;
  // Literals the registry cannot multiply, which stay factors of their own.
  const unmultiplied: AST[] = [];
  const otherFactors: AST[] = [];

  for (const factor of factors) {
    if (isNumericValue(factor)) {
      if (literal === null) {
        literal = factor;
      } else {
        const product = evalMultiply(literal, factor, context.registry, numbersOf(context));
        if (product) literal = product;
        else unmultiplied.push(factor);
      }
    } else {
      otherFactors.push(factor);
    }
  }

  // Zero short-circuit: 0 · anything = 0.
  if (
    allows(context, 'zero-product') &&
    literal !== null &&
    unmultiplied.length === 0 &&
    getRealComponent(literal) === 0 &&
    getImagComponent(literal) === 0 &&
    // `0 · u` keeps its gap where `u` may have no value (D45 B6).
    !otherFactors.some(f => mayHaveNoValue(f, context) || mayHaveGap(f, context))
  ) {
    return createNumericNode(0);
  }

  // Combine repeated factors by grouping by base, tracking exponents
  // x * x^2 * x^(-1) = x^(1+2-1) = x^2
  const factorCounts = new Map<Hash, { factor: AST; power: number; written: AST[] }>();
  const merge = allows(context, 'merge-integer-exponents');

  for (const factor of otherFactors) {
    let base: AST;
    let exponent: number;

    // Check if this is a power. Only an integer exponent merges: over ℝ,
    // `x**0.5 * x**0.5` is NaN for x < 0 but `x` is not, so merging a
    // fractional exponent would widen the domain (D10, ticket 0062). A
    // fractional power is a factor of its own.
    if (
      isPowerNode(factor) &&
      factor.terms.length === 2 &&
      isNumericValue(factor.terms[1]) &&
      getImagComponent(factor.terms[1]) === 0 &&
      Number.isInteger(getRealComponent(factor.terms[1]))
    ) {
      base = factor.terms[0];
      exponent = getRealComponent(factor.terms[1]);
    }
    // Otherwise it's just a factor with exponent 1
    else {
      base = factor;
      exponent = 1;
    }

    // Without the merge rule, each factor is its own entry, as written.
    const hash = merge ? base.hash : (`${factorCounts.size}` as Hash);
    if (!merge) {
      base = factor;
      exponent = 1;
    }
    if (factorCounts.has(hash)) {
      const existing = factorCounts.get(hash)!;
      existing.written.push(factor);
      const leftNode = createNumericNode(existing.power);
      const rightNode = createNumericNode(exponent);
      const sum = evalAdd(leftNode, rightNode, context.registry, numbersOf(context));
      existing.power =
        sum && isNumericValue(sum) ? getRealComponent(sum) : existing.power + exponent;
    } else {
      factorCounts.set(hash, { factor: base, power: exponent, written: [factor] });
    }
  }

  // Build folded factors
  const foldedFactors: AST[] = [];

  // Emit the combined literal. Drop a literal-1 (pure real one with no
  // imag part) unless it's the only thing the Product reduces to —
  // x · 1 → x, but `1` alone stays `1`.
  if (literal !== null) {
    const re = getRealComponent(literal);
    const im = getImagComponent(literal);
    const isOne = re === 1 && im === 0;
    if (!isOne || factorCounts.size + unmultiplied.length === 0) {
      foldedFactors.push(literal);
    }
  }
  foldedFactors.push(...unmultiplied);

  // Add repeated factors as powers
  for (const { factor, power, written } of factorCounts.values()) {
    if (power === 0) {
      // x^0 = 1, skip; but `u / u` keeps its gap where `u` may have no
      // value (D45 B6), so its factors stay as written.
      if (mayHaveNoValue(factor, context)) foldedFactors.push(...written);
      // `1 + 0 * u`: 1 where `u` is defined, at its zeros too.
      else if (mayHaveGap(factor, context)) {
        foldedFactors.push(new Sum([createNumericNode(1), zeroTimes(factor)]));
      }
      continue;
    } else if (power === 1) {
      foldedFactors.push(factor);
    } else {
      foldedFactors.push(new Power([factor, createNumericNode(power)]));
    }
  }

  if (foldedFactors.length === 0) {
    return createNumericNode(1);
  }

  if (foldedFactors.length === 1) {
    return foldedFactors[0];
  }

  return new Product(foldedFactors);
}

/**
 * Fold Power operations
 */
function foldPower(node: PowerNode, context: CASContext): AST {
  // If all terms are float literals, evaluate right-to-left
  // Power([2, 3, 2]) = 2^(3^2) = 2^9 = 512
  if (
    allows(context, 'fold-literal-arithmetic') &&
    node.terms.every(term => isNumericValue(term))
  ) {
    let result: AST = node.terms[node.terms.length - 1];
    for (let i = node.terms.length - 2; i >= 0; i--) {
      const base = node.terms[i];
      const powerResult = evalPower(base, result, context.registry, numbersOf(context));
      if (!powerResult) {
        // If evaluation fails, return original node
        return node;
      }
      result = powerResult;
    }
    return result;
  }

  // Simplify x^1 = x
  if (allows(context, 'power-one') && node.terms.length === 2 && isNumericValue(node.terms[1])) {
    if (getRealComponent(node.terms[1]) === 1 && getImagComponent(node.terms[1]) === 0) {
      return node.terms[0];
    }
  }

  // Simplify x^0 = 1, unless x may have no value (D45 B2, B6).
  if (
    allows(context, 'power-zero') &&
    node.terms.length === 2 &&
    isNumericValue(node.terms[1]) &&
    !mayHaveNoValue(node.terms[0], context)
  ) {
    if (getRealComponent(node.terms[1]) === 0 && getImagComponent(node.terms[1]) === 0) {
      return createNumericNode(1);
    }
  }

  // sqrt(u)^(2k) → u^k: holds in ℂ only (rewrites.ts).
  const exponent = node.terms.length === 2 ? realIntegerLiteral(node.terms[1]) : null;
  if (
    allows(context, 'square-of-sqrt') &&
    exponent !== null &&
    exponent !== 0 &&
    exponent % 2 === 0 &&
    isSqrtCall(node.terms[0])
  ) {
    const u = node.terms[0].args[0];
    return exponent === 2 ? u : new Power([u, createNumericNode(exponent / 2)]);
  }

  return node;
}

/** The value of a real integer literal, or null. */
function realIntegerLiteral(node: AST): number | null {
  if (!isNumericValue(node) || getImagComponent(node) !== 0) return null;
  const v = getRealComponent(node);
  return Number.isInteger(v) ? v : null;
}

/** A one-argument call of `sqrt`. */
function isSqrtCall(node: AST): node is CallExpressionNode {
  return isCallExpressionNode(node) && node.callee.name === 'sqrt' && node.args.length === 1;
}

/** The constraint `foldConstants` attached to an already-folded node. */
function constraintOf(node: AST): Constraint | undefined {
  return (node as { constraint?: Constraint }).constraint;
}

/**
 * Fold function calls - evaluate if all arguments are literals
 */
function foldCallExpression(node: CallExpressionNode, context: CASContext): AST {
  if (isConditionalCall(node as AST)) return foldConditional(node, context) ?? node;
  if (allows(context, 'fold-literal-call')) {
    const value = evalCall(node.callee.name, node.args, context.registry, numbersOf(context));
    if (value) return value;
  }
  return foldSqrtOfSquare(node, context) ?? node;
}

/**
 * `sqrt(u^2)`: `u` where u ≥ 0 is known, else `abs(u)` where u is known
 * to be real (D30 §8, ticket 0220). Null when neither applies.
 */
function foldSqrtOfSquare(node: CallExpressionNode, context: CASContext): AST | null {
  if (!isSqrtCall(node)) return null;
  const arg = node.args[0];
  if (!isPowerNode(arg) || arg.terms.length !== 2 || realIntegerLiteral(arg.terms[1]) !== 2) {
    return null;
  }
  const u = arg.terms[0];
  const c = constraintOf(u);
  if (!c || !isPurelyReal(c)) return null;
  if (allows(context, 'sqrt-of-square-nonnegative') && c.real.min.value >= 0) return u;
  if (allows(context, 'sqrt-of-square-real') && context.registry.hasOperation('abs')) {
    return new CallExpression(new Identifier('abs'), [u]);
  }
  return null;
}
