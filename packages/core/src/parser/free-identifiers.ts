/**
 * Free-identifier extraction over normalized ASTs.
 *
 * Returns every identifier name *referenced* in an expression — i.e.
 * names that appear in positions where a value is read. Names that
 * appear only as the LHS of an assignment (`name :=`) or as the name of
 * a function definition are *not* included; those are the binding
 * sites, not free references.
 *
 * This is the lightweight pass downstream consumers use to answer
 * "which variables does this cell read?". It does **not** distinguish
 * static-vs-varying classifications (that's a separate pass that
 * requires the multi-cell context); for that work, the analysis layer
 * (`analysis/resolve.ts`, `analysis/rate.ts`) is the authoritative path. But for tasks like
 * single-cell plot-type inference (`is this an explicit2D, given one
 * free variable on the RHS?`), this helper is sufficient and cheap.
 *
 * Call-site context determines what counts as "free":
 *   - `collectFreeIdentifiers(ast)` returns *all* referenced identifiers.
 *   - Callers that have a list of binding names (other cells defining
 *     `A := ...`, `B := ...`, etc.) subtract those from the result to
 *     find variables that genuinely come from outside the program.
 */

import type { AST, BindingNode } from './ast.js';
import {
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isCallExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isFiniteSetNode,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isRangeNode,
  isSetBuilderNode,
  isReduceNode,
  isTupleNode,
  isIndexNode,
  isDestructureNode,
  patternNames,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isProductNode,
  isSumNode,
  isValueNode,
  isTemplateNode,
  isBindingNode,
} from './ast.js';

/**
 * Walk the AST and add every referenced identifier name to `out`.
 *
 * In-place variant — useful when collecting across multiple ASTs into
 * a shared set without repeated allocation. Consumers building a single
 * fresh set should prefer `collectFreeIdentifiers(ast)`.
 */
function collectFreeIdentifiersInto(
  ast: AST,
  out: Set<string>,
  bound: ReadonlySet<string> = new Set()
): void {
  const into = (node: AST) => collectFreeIdentifiersInto(node, out, bound);

  if (isExpressionStatementNode(ast)) {
    into(ast.expression);
    return;
  }

  if (isIdentifierNode(ast)) {
    if (!bound.has(ast.name)) out.add(ast.name);
    return;
  }

  // Assignment: LHS is a binding site, RHS is a read site.
  if (isAssignmentExpressionNode(ast) || isDestructureNode(ast)) {
    into(ast.right);
    return;
  }

  // Function definition: the function name is a binding; the body and
  // any default-value params on the params list are read sites.
  if (isFunctionDefinitionNode(ast)) {
    into(ast.body);
    for (const param of ast.params) {
      into(param);
    }
    return;
  }

  if (isSumNode(ast)) {
    for (const term of ast.terms) into(term);
    return;
  }
  if (isProductNode(ast)) {
    for (const factor of ast.factors) into(factor);
    return;
  }
  if (isPowerNode(ast)) {
    for (const term of ast.terms) into(term);
    return;
  }

  if (isCallExpressionNode(ast)) {
    // Callee name is a function reference, not a variable read — skip.
    for (const arg of ast.args) into(arg);
    return;
  }

  if (isArrayExpressionNode(ast)) {
    for (const element of ast.elements) into(element);
    return;
  }

  if (isLogicalNotNode(ast)) {
    into(ast.arg);
    return;
  }
  if (isLogicalAndNode(ast)) {
    for (const term of ast.terms) into(term);
    return;
  }
  if (isLogicalOrNode(ast)) {
    for (const term of ast.terms) into(term);
    return;
  }

  if (isComparisonNode(ast)) {
    into(ast.left);
    into(ast.right);
    return;
  }

  if (isRangeNode(ast)) {
    into(ast.start);
    into(ast.end);
    if (ast.step) into(ast.step);
    return;
  }

  if (isIndexNode(ast)) {
    into(ast.object);
    into(ast.index);
    return;
  }

  if (isTupleNode(ast) || isFiniteSetNode(ast)) {
    for (const element of ast.elements) into(element);
    return;
  }

  // Set-builder (D53 §3): each name a clause binds or defines is bound in
  // the element and in every clause, the domains included (ticket 1378).
  if (isSetBuilderNode(ast)) {
    clausesInto(ast.element, ast.bindings, ast.clauses ?? [], out, bound);
    return;
  }

  // `sum(body, k in a..b, …)` (D53 §6): `k` is bound in the body
  // and the other clauses only.
  if (isReduceNode(ast)) {
    const more = ast.clauses ?? [];
    clausesInto(
      ast.body,
      [ast.binding, ...more.filter(isBindingNode)],
      more.filter(c => !isBindingNode(c)),
      out,
      bound
    );
    return;
  }

  // A string's placeholders read like any expression (ticket 0469).
  if (isTemplateNode(ast)) {
    for (const hole of ast.holes) into(hole);
    return;
  }

  // Literals carry no identifiers.
  if (isValueNode(ast)) return;
}

/**
 * Return the set of identifier names referenced anywhere in `ast`.
 *
 * Names that appear only as the LHS of an assignment or as the name of
 * a function definition are *not* included.
 */
export function collectFreeIdentifiers(ast: AST): Set<string> {
  const out = new Set<string>();
  collectFreeIdentifiersInto(ast, out);
  return out;
}

/**
 * If `ast` is an assignment (`name := value`), return the LHS name —
 * the variable this expression *produces*. Returns null otherwise.
 */
export function getProducedName(ast: AST): string | null {
  const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (isAssignmentExpressionNode(inner) && isIdentifierNode(inner.left)) {
    return inner.left.name;
  }
  return null;
}

/**
 * A comprehension's names (D53 §3, ticket 1344): every name a clause binds
 * or defines is bound in the element and in all of its clauses, the
 * bindings' domains included (ticket 1378).
 */
function clausesInto(
  element: AST,
  bindings: readonly BindingNode[],
  clauses: readonly AST[],
  out: Set<string>,
  bound: ReadonlySet<string>
): void {
  const inner = new Set(bound);
  for (const binding of bindings) inner.add(binding.variable.name);
  for (const c of clauses) {
    if (isAssignmentExpressionNode(c)) inner.add(c.left.name);
    else if (isDestructureNode(c)) for (const n of patternNames(c.pattern)) inner.add(n.name.name);
  }
  collectFreeIdentifiersInto(element, out, inner);
  for (const binding of bindings) collectFreeIdentifiersInto(binding.domain, out, inner);
  for (const c of clauses) {
    if (isAssignmentExpressionNode(c) || isDestructureNode(c)) {
      collectFreeIdentifiersInto(c.right, out, inner);
    } else collectFreeIdentifiersInto(c, out, inner);
  }
}
