/**
 * The curve somebody means who writes a point with a free name,
 * `(cos(t), sin(t))`, as other plotting tools read it (ticket 1430,
 * D68): here the name's range is written too.
 */
import type { AST } from '../parser/ast.js';
import {
  isCallExpressionNode,
  isExpressionStatementNode,
  isIdentifierNode,
  isTupleNode,
  isValueNode,
} from '../parser/ast.js';
import { mapChildren } from '../parser/map-children.js';
import { parse, tokenize, type Fix } from '../parser/main.js';

export interface CurveFix {
  /** The whole cell as the curve. */
  text: string;
  fix: Fix;
}

/**
 * `source` drawn as `name` runs from 0 to 1, or to 2π when `name` is only
 * read inside `sin` and `cos`; undefined when the cell is not a pair.
 */
export function curveFix(source: string, name: string): CurveFix | undefined {
  let ast: AST;
  try {
    ast = parse(tokenize(source));
  } catch {
    return undefined;
  }
  const pair = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (!isTupleNode(pair) || pair.elements.length !== 2) return undefined;
  const end = pair.elements.every(e => onlyInWaves(e, name)) ? '2*pi' : '1';
  const range = ` : 0 <= ${name} <= ${end} }`;
  const at = source.trimEnd().length;
  return {
    text: `{ ${source.trim()}${range}`,
    fix: {
      title: `Draw it for \`${name}\` from 0 to ${end}`,
      edits: [
        { range: [0, 0], text: '{ ' },
        { range: [at, at], text: range },
      ],
    },
  };
}

function onlyInWaves(node: AST, name: string): boolean {
  if (isIdentifierNode(node)) return node.name !== name;
  if (isValueNode(node)) return true;
  if (isCallExpressionNode(node) && ['sin', 'cos'].includes(node.callee.name)) return true;
  let only = true;
  mapChildren(node, child => {
    only &&= onlyInWaves(child, name);
    return child;
  });
  return only;
}
