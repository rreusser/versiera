/**
 * Binding — the `createMath` facade's representation of a user-defined
 * function or value declaration (`math.define`), which it inlines into
 * expressions before evaluating them.
 *
 *   f(a, b) := a + b   →  Binding { name: 'f', params: [a, b], body: a+b }
 *   f(a)    := a + b   →  Binding { name: 'f', params: [a],    body: a+b }
 *   f       := a + b   →  Binding { name: 'f', params: [],     body: a+b }
 *
 * The parameter list is *just* the explicit declaration of which
 * identifiers in the body are locally bound. Everything else (free
 * variables in the body) is captured from the call site's scope —
 * lexical-closure semantics, exactly like a JavaScript closure.
 *
 * Substitution is uniform across all three shapes:
 *   - reference is a `CallExpression` for arity > 0 (substitute args
 *     for params with hygienic renaming);
 *   - reference is a bare `IdentifierNode` for arity 0 (substitute the
 *     body directly).
 *
 * Free vars never get renamed during substitution — they pass through
 * the substituted body unchanged and resolve at the call site.
 */

import type { AST } from '../../parser/ast.js';
import {
  DestructureNode,
  IndexNode,
  createRealNode,
  isAssignmentExpressionNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  isDestructureNode,
  isIdentifierNode,
  isTupleNode,
  patternNames,
  type IdentifierNode,
} from '../../parser/ast.js';
import { substituteIdentifier } from './substitute.js';

/**
 * A user-defined binding — function or value, unified.
 *
 * Arity-0 bindings (`params: []`) represent value cells like
 * `f := body`; arity-N bindings represent functions `f(p1, ..., pN) := body`.
 */
export interface Binding {
  /** The name being bound */
  name: string;
  /** Locally-bound parameter names (empty for value cells) */
  params: IdentifierNode[];
  /** The body expression that gets substituted at reference sites */
  body: AST;
}

/**
 * Try to extract a Binding from an AST: a `:=` value declaration or a
 * function definition. Returns null for anything else (a bare
 * expression like `2 + 3`, or an `=` comparison).
 */
export function astAsBinding(ast: AST): Binding | null {
  if (isExpressionStatementNode(ast)) {
    return astAsBinding(ast.expression);
  }
  if (isFunctionDefinitionNode(ast)) {
    // A pattern parameter (D52 §3) is one name, which the body indexes:
    // reading it through the pattern checks the argument's components.
    let body = ast.body;
    ast.written?.params.forEach((pattern, k) => {
      if (!isTupleNode(pattern)) return;
      const param = ast.params[k];
      body = substituteIdentifier(body, param.name, new DestructureNode(pattern, param));
    });
    return { name: ast.name.name, params: ast.params, body };
  }
  if (isAssignmentExpressionNode(ast) && ast.operator === ':=' && isIdentifierNode(ast.left)) {
    return { name: ast.left.name, params: [], body: ast.right };
  }
  return null;
}

/**
 * Every binding an AST makes: one for `name := value` and `f(x) := body`,
 * one per name for `(u, v) := p` (D52 §3), none for an expression.
 */
export function astAsBindings(ast: AST): Binding[] {
  const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (isDestructureNode(inner)) {
    return patternNames(inner.pattern).map(({ name, path }) => ({
      name: name.name,
      params: [],
      body: path.reduce((node: AST, k) => new IndexNode(node, createRealNode(k)), inner),
    }));
  }
  const binding = astAsBinding(inner);
  return binding ? [binding] : [];
}
