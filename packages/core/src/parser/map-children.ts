/**
 * A structural map over the AST: one node rebuilt from its transformed
 * children. The parser reads a function's parameter patterns with it
 * (ticket 2477), and `api/inlining/substitute.ts` substitutes with it.
 */

import type { AST } from './ast.js';
import {
  isSumNode,
  isProductNode,
  isPowerNode,
  isLogicalNotNode,
  isLogicalAndNode,
  isLogicalOrNode,
  isComparisonNode,
  isRangeNode,
  isArrayExpressionNode,
  isCallExpressionNode,
  isExpressionStatementNode,
  isAssignmentExpressionNode,
  isFunctionDefinitionNode,
  isTupleNode,
  isIndexNode,
  isDestructureNode,
  isTemplateNode,
  isSetBuilderNode,
  isBindingNode,
  isFiniteSetNode,
  isReduceNode,
  isIdentifierNode,
  isValueNode,
  ReduceNode,
  TupleNode,
  IndexNode,
  DestructureNode,
  TemplateNode,
  SetBuilderNode,
  BindingNode,
  FiniteSetNode,
  SumNode,
  ProductNode,
  PowerNode,
  LogicalNotNode,
  LogicalAndNode,
  LogicalOrNode,
  ComparisonNode,
  RangeNode,
  ArrayExpressionNode,
  CallExpressionNode,
  ExpressionStatementNode,
  AssignmentExpressionNode,
  FunctionDefinitionNode,
  setRange,
} from './ast.js';

/**
 * Apply `transform` to each child of an AST node and return a new node
 * of the same type with the transformed children. Leaf nodes
 * (Identifier, Value) are returned unchanged. The new node keeps the
 * old one's source range, and a comprehension or a sum keeps its
 * clauses.
 *
 * This is a structural fold — every node type that contains child
 * AST nodes must be enumerated here.
 */
export function mapChildren(ast: AST, transform: (child: AST) => AST): AST {
  if (isIdentifierNode(ast) || isValueNode(ast)) return ast;
  const out = rebuild(ast, transform);
  return ast.range && !out.range ? setRange(out, ast.range) : out;
}

function rebuild(ast: AST, transform: (child: AST) => AST): AST {
  if (isSumNode(ast)) return new SumNode(ast.terms.map(transform));
  if (isProductNode(ast)) return new ProductNode(ast.factors.map(transform));
  if (isPowerNode(ast)) return new PowerNode(ast.terms.map(transform));
  if (isLogicalNotNode(ast)) return new LogicalNotNode(transform(ast.arg));
  if (isLogicalAndNode(ast)) return new LogicalAndNode(ast.terms.map(transform), ast.chain);
  if (isLogicalOrNode(ast)) return new LogicalOrNode(ast.terms.map(transform));
  if (isComparisonNode(ast)) {
    return new ComparisonNode(ast.operator, transform(ast.left), transform(ast.right));
  }
  if (isRangeNode(ast)) {
    return new RangeNode(
      transform(ast.start),
      transform(ast.end),
      ast.step ? transform(ast.step) : undefined
    );
  }
  if (isArrayExpressionNode(ast)) {
    return new ArrayExpressionNode(ast.elements.map(transform));
  }
  if (isCallExpressionNode(ast)) {
    // The callee is the function-name slot, not an expression to transform.
    return new CallExpressionNode(ast.callee, ast.args.map(transform));
  }
  if (isExpressionStatementNode(ast)) {
    return new ExpressionStatementNode(transform(ast.expression));
  }
  if (isAssignmentExpressionNode(ast)) {
    // The left side is the name being defined; only the right side is transformed.
    return new AssignmentExpressionNode(ast.left, transform(ast.right), ast.operator);
  }
  if (isFunctionDefinitionNode(ast)) {
    // The name and the parameters introduce names; only the body is
    // visited. A changed body is no longer the one written, so the
    // written form (ticket 2477) is not carried over.
    return new FunctionDefinitionNode(ast.name, ast.params, transform(ast.body));
  }

  // Tuples and collections (D52 §3, D53). A binding's name is the binding
  // site, like a function's parameter: only its domain is transformed, and
  // a range stays a range.
  if (isTupleNode(ast)) return new TupleNode(ast.elements.map(transform));
  if (isIndexNode(ast)) return new IndexNode(transform(ast.object), transform(ast.index));
  if (isDestructureNode(ast)) return new DestructureNode(ast.pattern, transform(ast.right));
  if (isFiniteSetNode(ast)) return new FiniteSetNode(ast.elements.map(transform));
  if (isBindingNode(ast)) {
    const domain = transform(ast.domain);
    if (isRangeNode(ast.domain) && !isRangeNode(domain)) {
      throw new Error('mapChildren: a binding domain must remain a Range');
    }
    return new BindingNode(ast.variable, domain, ast.interval);
  }
  if (isSetBuilderNode(ast)) {
    return new SetBuilderNode(
      transform(ast.element),
      ast.bindings.map(b => asBinding(transform(b))),
      ast.ordered,
      ast.clauses?.map(transform)
    );
  }

  if (isTemplateNode(ast)) return new TemplateNode(ast.parts, ast.holes.map(transform));

  // `sum`/`prod` (D53 §6): like a set-builder, the binding's name is a binding site.
  if (isReduceNode(ast)) {
    return new ReduceNode(
      ast.operator,
      transform(ast.body),
      asBinding(transform(ast.binding)),
      ast.clauses?.map(transform)
    );
  }

  // Leaves were returned by `mapChildren`.
  throw new Error(`mapChildren: unhandled node type ${ast.type}`);
}

function asBinding(node: AST): BindingNode {
  if (!isBindingNode(node)) throw new Error('mapChildren: a binding must remain a Binding');
  return node;
}
