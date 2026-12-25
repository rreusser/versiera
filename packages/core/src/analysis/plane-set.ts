/**
 * A set of the plane's own points given by a condition (D68 L5, ticket
 * 1005): `{ (x, y) : x^2 + y^2 < 1 }`, where the element is the cell's
 * screen axes and nothing gives them a range, is the region the condition
 * `x^2 + y^2 < 1` is, and `{ (x, y) : x^2 + y^2 = 1 }` the curve the
 * equation is. In a view with a complex plane `{ z : abs(z) < 1 }` is
 * read the same way.
 *
 * The set is read as its condition, which every phase after parsing
 * already knows, so the two draw alike. An interval clause on one of the
 * axes (`{ (x, y) : 0 <= x <= 1 }`) is a condition on it, unless every
 * axis has one: then the set is the image of its parameters, as with any
 * other names (D54 §1).
 */

import type { AST, BindingNode } from '../parser/ast.js';
import {
  AssignmentExpressionNode,
  ComparisonNode,
  LogicalAndNode,
  isAssignmentExpressionNode,
  isComparisonNode,
  isContinuousBinding,
  isDefinitionClause,
  isExpressionStatementNode,
  isIdentifierNode,
  isRangeNode,
  isSetBuilderNode,
  isTupleNode,
  setRange,
} from '../parser/ast.js';

/** `0 <= x < 1` written as the interval clause `b` was. */
function asCondition(b: BindingNode): AST {
  if (!isRangeNode(b.domain)) return b;
  const { start, end } = b.domain;
  const chain = new LogicalAndNode(
    [
      new ComparisonNode(b.interval?.openStart ? '<' : '<=', start, b.variable),
      new ComparisonNode(b.interval?.openEnd ? '<' : '<=', b.variable, end),
    ],
    true
  );
  return b.range ? setRange(chain, b.range) : chain;
}

/** The names an element is made of, when it is a point of names: `(x, y)`, `z`. */
function pointNames(element: AST): string[] | undefined {
  if (isIdentifierNode(element)) return [element.name];
  if (!isTupleNode(element)) return undefined;
  const names = element.elements.map(e => (isIdentifierNode(e) ? e.name : undefined));
  return names.every(n => n !== undefined) ? (names as string[]) : undefined;
}

/** The condition `ast` stands for when it is a set of the plane's points, else undefined. */
function conditionOf(
  ast: AST,
  axes: readonly string[],
  complex: string | null | undefined
): AST | undefined {
  if (!isSetBuilderNode(ast) || ast.ordered || (ast.written && !isSetBuilderNode(ast.written)))
    return undefined;
  const names = pointNames(ast.element);
  if (!names) return undefined;
  const plane = axes.slice(0, 2);
  const isPoint = names.length === 2 && names.every((n, k) => n === plane[k]);
  if (!isPoint && !(names.length === 1 && names[0] === complex)) return undefined;
  const clauses = ast.clauses ?? [];
  if (clauses.some(isDefinitionClause)) return undefined;
  if (!ast.bindings.every(b => isContinuousBinding(b) && names.includes(b.variable.name))) {
    return undefined;
  }
  if (names.every(n => ast.bindings.some(b => b.variable.name === n))) return undefined;
  const conditions = [...ast.bindings.map(asCondition), ...clauses];
  if (conditions.length === 0) return undefined;
  const isEquation = (c: AST) => isComparisonNode(c) && c.operator === '=';
  // One equation is its curve; an equation beside a condition cuts a curve,
  // which is not a region.
  if (conditions.some(isEquation) && conditions.length > 1) return undefined;
  if (conditions.length === 1) return conditions[0];
  // In the order written.
  conditions.sort((a, b) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0));
  const all = new LogicalAndNode(conditions);
  return ast.range ? setRange(all, ast.range) : all;
}

/**
 * A cell's value, or the value it defines, with a set of the plane's
 * points read as its condition.
 */
export function planeSets(
  ast: AST,
  axes: readonly string[],
  complex: string | null | undefined
): AST {
  if (isExpressionStatementNode(ast)) return planeSets(ast.expression, axes, complex);
  if (isAssignmentExpressionNode(ast) && ast.operator === ':=') {
    const c = conditionOf(ast.right, axes, complex);
    if (!c) return ast;
    const out = new AssignmentExpressionNode(ast.left, c, ast.operator);
    return ast.range ? setRange(out, ast.range) : out;
  }
  return conditionOf(ast, axes, complex) ?? ast;
}
