import type { AST, ComparisonNode } from './ast.js';
import {
  isSumNode,
  isProductNode,
  isValueNode,
  isIdentifierNode,
  isPowerNode,
  isLogicalNotNode,
  isLogicalAndNode,
  isLogicalOrNode,
  isComparisonNode,
  isRangeNode,
  isCallExpressionNode,
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  isTupleNode,
  isIndexNode,
  isDestructureNode,
  isPatternClause,
  isSetBuilderNode,
  isBindingNode,
  isReduceNode,
  isFiniteSetNode,
  isTemplateNode,
  ProductNode as Product,
  createRealNode,
} from './ast.js';
import { isRealValue, isComplexValue, isStringValue, isBooleanValue } from '../values/main.js';
import { escapeStringText, quoteString } from './string-literal.js';

/** A name for a value the serializer does not know, for its error. */
function describeValue(value: unknown): string {
  return (value as { constructor?: { name?: string } } | null)?.constructor?.name ?? typeof value;
}

/**
 * Helper: Check if node is a real literal with specific value
 */
function isRealLiteral(node: AST, value: number): boolean {
  if (isValueNode(node) && isRealValue(node.value)) {
    return node.value.value === value;
  }
  return false;
}

/**
 * Helper: Check if node is -1 (for negation detection)
 */
function isNegativeOne(node: AST): boolean {
  return isRealLiteral(node, -1);
}

/** Helper: `Power([x, -1])`, which the parser builds for `/ x`. */
function isReciprocal(node: AST): boolean {
  return isPowerNode(node) && node.terms.length === 2 && isNegativeOne(node.terms[1]);
}

/**
 * Strip singleton Sum/Product/Power wrappers. `Sum([x])` and `Product([x])`
 * serialize to the same text as `x` (the n-ary serializers special-case
 * length 1), but parens-decision helpers like `isSumNode` see the wrapper.
 * The parser never produces singleton n-ary nodes — only the CAS and the
 * fuzz generator do — so wrapping `Power([t, Sum([f(x)])])` as
 * `t ** (f(x))` doesn't round-trip: the parens vanish on reparse.
 */
function unwrapSingleton(node: AST): AST {
  if (isSumNode(node) && node.terms.length === 1) return unwrapSingleton(node.terms[0]);
  if (isProductNode(node) && node.factors.length === 1) return unwrapSingleton(node.factors[0]);
  if (isPowerNode(node) && node.terms.length === 1) return unwrapSingleton(node.terms[0]);
  return node;
}

/**
 * A chained comparison's comparisons (ticket 1338), when `node` was
 * written as one and still has its shape: every term a comparison of one
 * family, each right operand the next one's left. Otherwise undefined,
 * and it prints with `&&`.
 */
function chainOf(node: AST): ComparisonNode[] | undefined {
  if (!isLogicalAndNode(node) || !node.chain || node.terms.length < 2) return undefined;
  const terms = node.terms;
  if (!terms.every(isComparisonNode)) return undefined;
  const cmps = terms as ComparisonNode[];
  for (let k = 0; k + 1 < cmps.length; k++) {
    if (cmps[k].right.hash !== cmps[k + 1].left.hash) return undefined;
  }
  return cmps;
}

/**
 * How tightly `node`'s printed form binds, on the parser's precedence
 * scale (`getOperatorPrecedence` in parse.ts): `||` 3, `&&` 4,
 * `=`/`==`/`!=` 8, `<`/`>`/`<=`/`>=` 9, `..` 10, `+`/`-` 11, `*`/`/` 12,
 * `**` 13, a prefix `!` or `-` 14, and an atom (name, call, literal,
 * array, set) 100. A child printed in a slot that needs more than its
 * precedence is parenthesized, so the text re-parses as the same tree
 * (ticket 0234).
 */
function precedence(node: AST): number {
  // An expression statement prints as its expression.
  if (isExpressionStatementNode(node)) return precedence(node.expression);
  const eff = unwrapSingleton(node);
  if (isLogicalOrNode(eff)) return eff.terms.length > 1 ? 3 : 100;
  if (isLogicalAndNode(eff)) {
    const chain = chainOf(eff);
    if (chain) return precedence(chain[0]);
    return eff.terms.length > 1 ? 4 : 100;
  }
  if (isComparisonNode(eff)) {
    return eff.operator === '=' || eff.operator === '==' || eff.operator === '!=' ? 8 : 9;
  }
  if (isRangeNode(eff)) return 10;
  if (isSumNode(eff)) return 11;
  if (isProductNode(eff)) return 12;
  if (isPowerNode(eff)) return 13;
  if (isLogicalNotNode(eff)) return 14;
  if (isValueNode(eff)) {
    const v = eff.value;
    if (isRealValue(v)) return v.value < 0 ? 14 : 100;
    if (isComplexValue(v)) {
      if (v.re !== 0) return 11;
      return v.im < 0 ? 14 : 100;
    }
    return 100;
  }
  if (isAssignmentExpressionNode(eff) || isFunctionDefinitionNode(eff) || isDestructureNode(eff)) {
    return 0;
  }
  return 100;
}

/** Serialize `node`, parenthesized when it binds more loosely than `min`. */
function operand(node: AST, min: number): string {
  const str = serialize(node);
  return precedence(node) < min ? `(${str})` : str;
}

/**
 * If `node` represents a negative quantity in one of the shapes below,
 * return the positive quantity (the node WITHOUT the leading minus sign).
 * Otherwise return `null`.
 *
 * Used by the Sum serializer to choose between `+ x` and `- x` for
 * each term. The shapes we recognize:
 *
 *   ValueNode(RealValue(-x))           → return RealValue(+x)
 *   Product([-1, rest...])             → return rest (one factor, or a Product)
 *   Product([RealValue(-x), rest...])  → return Product([+x, rest...])
 *
 * The parser builds `a - b` as `Sum([a, Product([-1, b])])`, and `a - b * c`
 * as `Sum([a, Product([-1, b, c])])`, so the first shape inverts it exactly.
 * Factors of `1` are kept: `a - 1 * b` is `Product([-1, 1, b])`, which is a
 * different tree from `a - b` (ticket 0244). The other two shapes come only
 * from the CAS or the fuzz generator; they print text of the same value.
 *
 * Anything else returns null and the Sum serializer falls back to `+`.
 */
function extractNegation(node: AST): AST | null {
  if (isValueNode(node) && isRealValue(node.value) && node.value.value < 0) {
    return createRealNode(-node.value.value);
  }
  if (isProductNode(node) && node.factors.length >= 2) {
    const [first, ...rest] = node.factors;
    if (isNegativeOne(first)) {
      return rest.length === 1 ? rest[0] : new Product(rest);
    }
    if (isValueNode(first) && isRealValue(first.value) && first.value.value < 0) {
      return new Product([createRealNode(-first.value.value), ...rest]);
    }
  }
  return null;
}

/**
 * Serialize the factors of a Product, inverting the parser (ticket 0244):
 *
 * - A `-1` followed by a factor `f` is a prefix minus on `f`. The parser
 *   builds `-f` as `Product([-1, f])` and flattens it into the enclosing
 *   product, so `-a * b`, `a * -b` and `-(-5)` are `[-1, a, b]`,
 *   `[a, -1, b]` and `[-1, -1, 5]`. A power after the minus is
 *   parenthesized, `-(2 ** 2)`, to show the grouping (the parser reads
 *   `-2 ** 2` the same way), and so is a factor whose text starts with `-`.
 * - `Power([x, -1])` after the first factor is `/ x`.
 * - Every other factor, a `1` included, prints as itself. Dropping a `1`
 *   would print text that re-parses as a different tree: `1 * 2` is
 *   `Product([1, 2])`, not `2`, and `-1` is `Product([-1, 1])`.
 *
 * A `-1` with no factor to negate (last, or before a divisor) prints as
 * `-1`; that re-parses as `-1 * 1`, the same value. The parser never
 * builds that shape.
 */
function serializeFactors(factors: readonly AST[]): string {
  // Returns the text of the factor starting at `i`, and where the next one starts.
  const negates = (i: number) => {
    const next = factors[i + 1];
    return isNegativeOne(factors[i]) && next !== undefined && !isReciprocal(next);
  };
  const item = (i: number, min = 12): [string, number] => {
    if (!negates(i)) return [operand(factors[i], min), i + 1];
    const [text, end] = item(i + 1, 14);
    return [`-${text.startsWith('-') ? `(${text})` : text}`, end];
  };

  let [result, i] = item(0);
  while (i < factors.length) {
    const f = factors[i];
    if (isReciprocal(f)) {
      // A divisor binds tighter than `*`: `a / (b * c)` is not `a / b * c`.
      result += ` / ${operand((f as { terms: AST[] }).terms[0], 13)}`;
      i++;
    } else {
      const [text, end] = item(i);
      result += ` * ${text}`;
      i = end;
    }
  }
  return result;
}

/**
 * Serialize an AST to a canonical string representation
 */
export function serialize(node: AST): string {
  if (isValueNode(node)) {
    const value = node.value;

    // Handle different value types
    if (isRealValue(value)) {
      return String(value.value);
    }

    if (isComplexValue(value)) {
      const { re, im } = value;

      // A zero imaginary part keeps its `i`: printed as the real `re`, the
      // text would parse to a real number (ticket 2139).
      if (im === 0) {
        return re === 0 ? '0i' : `${re} + 0i`;
      }

      // Pure imaginary number
      if (re === 0) {
        return im === 1 ? 'i' : im === -1 ? '-i' : `${im}i`;
      }

      // Complex number with both components
      if (im >= 0) {
        const imagStr = im === 1 ? 'i' : `${im}i`;
        return `${re} + ${imagStr}`;
      } else {
        const imagStr = im === -1 ? 'i' : `${-im}i`;
        return `${re} - ${imagStr}`;
      }
    }

    if (isStringValue(value)) {
      return quoteString(value.value);
    }

    if (isBooleanValue(value)) {
      return String(value.value);
    }

    throw new Error(`Cannot serialize a literal of unknown value type: ${describeValue(value)}`);
  }

  if (isIdentifierNode(node)) {
    return node.name;
  }

  if (isSumNode(node)) {
    // Serialize sum, emitting subtraction for terms whose leading
    // sign is negative. The parser normalizes subtraction into
    // several shapes that all mean "minus": we recognize them all
    // via extractNegation so serialize ∘ parse is idempotent.
    //
    // Shapes treated as subtraction:
    //   ValueNode(RealValue(-x))                  →  ` - x`
    //   Product([-1, rest...])                    →  ` - serialize(Product([rest...]))`
    //   Product([RealValue(-x), rest...])         →  ` - x * serialize(rest...)`
    if (node.terms.length === 0) return '0';
    if (node.terms.length === 1) return serialize(node.terms[0]);

    // A term binds at least as tightly as `+`; what follows a `-` binds
    // tighter, or `a - (b + c)` would print as `a - b + c` (ticket 0234).
    let result = operand(node.terms[0], 11);
    for (let i = 1; i < node.terms.length; i++) {
      const term = node.terms[i];
      const neg = extractNegation(term);
      if (neg !== null) {
        result += ` - ${operand(neg, 12)}`;
      } else {
        result += ` + ${operand(term, 11)}`;
      }
    }
    return result;
  }

  if (isProductNode(node)) {
    // Serialize product, handling Power([x, -1]) as division
    if (node.factors.length === 0) return '1';
    if (node.factors.length === 1) return serialize(node.factors[0]);

    return serializeFactors(node.factors);
  }

  if (isPowerNode(node)) {
    // Power is right-associative: serialize as a ** b ** c (evaluated as a ** (b ** c)).
    //
    // Parenthesization. `**` binds tighter than `+`, `-`, `*`, `/`, so
    // bases/exponents that are Sum or Product nodes need parens around
    // them or the parsed-back tree will have a different structure.
    //
    // Additionally, a base that's a bare negative real literal needs
    // parens: in this grammar `-4 ** 2` parses as `-(4 ** 2)`. To
    // preserve "base is the negative literal" intent we wrap it. We do
    // NOT wrap negative-leading exponents — those are right-side and
    // parse correctly without parens (`x ** -2` is unambiguous).
    if (node.terms.length === 0) return '1';
    if (node.terms.length === 1) return serialize(node.terms[0]);
    //
    // `precedence` checks the unwrapped form: singleton Sum/Product
    // wrappers serialize as their child, and parens around a
    // CallExpression / Identifier vanish on reparse. A base must be an
    // atom: a Power base is `(a ** b) ** c`, which would otherwise reparse
    // right-associatively (ticket 0204), and a prefix `!` or `-` would take
    // the whole power. An exponent may be a power or carry a sign.
    return node.terms.map((t, i) => operand(t, i === 0 ? 15 : 13)).join(' ** ');
  }

  if (isLogicalNotNode(node)) {
    // `!` applies to a primary, or to a whole power (`!a ** b` is
    // `!(a ** b)`), so anything looser is parenthesized.
    return `!${operand(node.arg, 13)}`;
  }

  if (isLogicalAndNode(node)) {
    // A chained comparison prints as written (D53 §3, ticket 1338).
    const chain = chainOf(node);
    if (chain) {
      const p = precedence(chain[0]);
      return (
        operand(chain[0].left, p + 1) +
        chain.map(c => ` ${c.operator} ${operand(c.right, p + 1)}`).join('')
      );
    }
    if (node.terms.length === 0) return 'true';
    if (node.terms.length === 1) return serialize(node.terms[0]);
    return node.terms.map(t => operand(t, 5)).join(' && ');
  }

  if (isLogicalOrNode(node)) {
    if (node.terms.length === 0) return 'false';
    if (node.terms.length === 1) return serialize(node.terms[0]);
    return node.terms.map(t => operand(t, 4)).join(' || ');
  }

  if (isComparisonNode(node)) {
    // Comparisons are left-associative: a left operand may be a comparison
    // of the same precedence, a right one may not. A logical operator on
    // either side is parenthesized: `y = (x > 0 && x < 1)` (ticket 0234).
    // A left comparison under one that chains (`<`, `<=`, `>`, `>=`, `==`)
    // is parenthesized too, or it would re-parse as a chain (ticket 1338).
    const p = precedence(node);
    const chains = node.operator !== '=' && node.operator !== '!=';
    return `${operand(node.left, chains ? p + 1 : p)} ${node.operator} ${operand(node.right, p + 1)}`;
  }

  if (isCallExpressionNode(node)) {
    return `${serialize(node.callee)}(${node.args.map(arg => serialize(arg)).join(', ')})`;
  }

  if (isArrayExpressionNode(node)) {
    return `[${node.elements.map(el => serialize(el)).join(', ')}]`;
  }

  if (isAssignmentExpressionNode(node)) {
    return `${serialize(node.left)} ${node.operator} ${serialize(node.right)}`;
  }

  if (isDestructureNode(node)) {
    return `${serialize(node.pattern)} := ${serialize(node.right)}`;
  }

  if (isExpressionStatementNode(node)) {
    return serialize(node.expression);
  }

  if (isFunctionDefinitionNode(node)) {
    // A pattern parameter prints as written (ticket 2477).
    const def = node.written ?? node;
    const params = def.params.map(p => serialize(p)).join(', ');
    return `${serialize(node.name)}(${params}) := ${serialize(def.body)}`;
  }

  if (isRangeNode(node)) {
    // Each bound binds tighter than `..`: `0..(1..2)` is not `0..1..2`.
    const base = `${operand(node.start, 11)}..${operand(node.end, 11)}`;
    return node.step ? `${base}..${operand(node.step, 11)}` : base;
  }

  // Tuples and collections (D52 §3, D53). A `,` ends an element at any precedence, so elements need no
  // parentheses. A one-tuple keeps its trailing comma, or it would
  // re-parse as `(e)`; a one-element set is `{ e }` (ticket 1337).
  // An index binds tighter than every operator (ticket 1341).
  if (isIndexNode(node)) {
    return `${operand(node.object, 99)}[${serialize(node.index)}]`;
  }

  if (isTupleNode(node)) {
    const items = node.elements.map(el => serialize(el));
    return items.length === 1 ? `(${items[0]},)` : `(${items.join(', ')})`;
  }

  if (isFiniteSetNode(node)) {
    const items = node.elements.map(el => serialize(el));
    return items.length === 0 ? '{}' : `{ ${items.join(', ')} }`;
  }

  if (isSetBuilderNode(node)) {
    // A literal whose ranges were spread prints as written (ticket 2732).
    if (node.written) return serialize(node.written);
    const clauses = [...node.bindings, ...writtenClauses(node.clauses)].map(c => serialize(c));
    const inner = `${serialize(node.element)} : ${clauses.join(', ')}`;
    return node.ordered ? `[ ${inner} ]` : `{ ${inner} }`;
  }

  if (isReduceNode(node)) {
    const clauses = [node.binding, ...writtenClauses(node.clauses)].map(c => serialize(c));
    return `${node.operator}(${serialize(node.body)}, ${clauses.join(', ')})`;
  }

  if (isBindingNode(node)) {
    // An interval clause as written (ticket 1338): `lo <= t < hi`.
    if (node.interval && isRangeNode(node.domain)) {
      const lo = node.interval.openStart ? '<' : '<=';
      const hi = node.interval.openEnd ? '<' : '<=';
      if (node.interval.descending) {
        const from = hi.replace('<', '>');
        const to = lo.replace('<', '>');
        return `${operand(node.domain.end, 10)} ${from} ${serialize(node.variable)} ${to} ${operand(node.domain.start, 10)}`;
      }
      return `${operand(node.domain.start, 10)} ${lo} ${serialize(node.variable)} ${hi} ${operand(node.domain.end, 10)}`;
    }
    // Always `in`, never the `∈` alias.
    return `${serialize(node.variable)} in ${serialize(node.domain)}`;
  }

  // A string with `${…}` placeholders (ticket 0469): each part escaped
  // knowing what follows it (a placeholder's `$`, or the closing quote).
  if (isTemplateNode(node)) {
    const text = node.parts.join('');
    const quote = text.includes('"') && !text.includes("'") ? "'" : '"';
    let out = quote;
    node.parts.forEach((part, i) => {
      const last = i === node.parts.length - 1;
      out += escapeStringText(part, quote, last ? '' : '$');
      if (!last) out += `\${${serialize(node.holes[i])}}`;
    });
    return out + quote;
  }

  // Type exhaustiveness check
  const _exhaustive: never = node;
  throw new Error(`Unknown node type: ${(_exhaustive as { type: string }).type}`);
}

/** A comprehension's clauses as written: a pattern prints in its binding. */
function writtenClauses(clauses: readonly AST[] = []): AST[] {
  return clauses.filter(c => !isPatternClause(c));
}
