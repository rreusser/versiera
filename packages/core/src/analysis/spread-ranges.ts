/**
 * A list or set literal that is exactly one range holds the range's
 * members (D53 §2 as amended 2026-12-21, ticket 2732): `{1..3}` is
 * `{1, 2, 3}` and `[1..3]` is `[1, 2, 3]`. A range beside other
 * members is a parse error (`rangeAmongMembers`), and with `L := 1..3`,
 * `{L}` is still the set of one list.
 *
 * The literal is read as a comprehension over the range, `{1..n}` as
 * `{k : k in 1..n}`, which every phase after parsing already knows and
 * plans as the range itself. The comprehension prints as the literal
 * written (`written`), so messages quote the source; the source text is
 * untouched.
 */

import type { AST } from '../parser/ast.js';
import {
  BindingNode,
  IdentifierNode,
  SetBuilderNode,
  isArrayExpressionNode,
  isFiniteSetNode,
  isIdentifierNode,
  isRangeNode,
  isValueNode,
  setRange,
} from '../parser/ast.js';
import { mapChildren } from '../parser/map-children.js';

/** A name no source can write, so it never shadows one that can. */
const MEMBER = 'member⋯';

const spreads = (ast: AST): boolean =>
  (isArrayExpressionNode(ast) || isFiniteSetNode(ast)) &&
  ast.elements.length === 1 &&
  isRangeNode(ast.elements[0]);

function anySpread(ast: AST): boolean {
  if (spreads(ast)) return true;
  if (isIdentifierNode(ast) || isValueNode(ast)) return false;
  let found = false;
  mapChildren(ast, child => {
    if (!found && anySpread(child)) found = true;
    return child;
  });
  return found;
}

function spread(ast: AST): AST {
  const out = isIdentifierNode(ast) || isValueNode(ast) ? ast : mapChildren(ast, spread);
  if (!spreads(out) || !(isArrayExpressionNode(out) || isFiniteSetNode(out))) return out;
  const range = out.elements[0];
  const member = () => {
    const name = new IdentifierNode(MEMBER);
    return range.range ? setRange(name, range.range) : name;
  };
  const binding = new BindingNode(member(), range);
  if (range.range) setRange(binding, range.range);
  const node = new SetBuilderNode(member(), [binding], isArrayExpressionNode(out));
  if (out.range) setRange(node, out.range);
  Object.defineProperty(node, 'written', { value: out, enumerable: false });
  return node;
}

/** `ast` with every list or set literal of one range read as its members. */
export function spreadRanges(ast: AST): AST {
  return anySpread(ast) ? spread(ast) : ast;
}
