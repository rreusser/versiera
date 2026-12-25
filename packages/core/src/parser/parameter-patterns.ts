/**
 * A function's parameter written as a pattern (D52 §3, ticket 2477):
 * `F((c, n)) := (c^2 + z, n + 1)` is `F(c_n) := (c_n[0]^2 + z, c_n[1] + 1)`.
 * The pattern is one parameter, and each of its names is read in the
 * body as the component it names, so everything after the parser sees
 * a function of names. The definition keeps the pattern as written.
 */

import type { AST, IdentifierNode as Identifier } from './ast.js';
import {
  IdentifierNode,
  IndexNode,
  createRealNode,
  isAssignmentExpressionNode,
  isBindingNode,
  isCallExpressionNode,
  isDestructureNode,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isReduceNode,
  isSetBuilderNode,
  patternNames,
  setRange,
} from './ast.js';
import { nameTwice } from './messages.js';
import { mapChildren } from './map-children.js';

/** Where a pattern's name sits: `((a, b), n)` puts `b` at `[0, 1]`. */
type Paths = Map<string, { param: string; path: readonly number[] }>;

/**
 * `params`, each a name or a `TupleNode` pattern, and `body` as a
 * function of names: one parameter per pattern, and each pattern name in
 * the body read as its component. Returns `undefined` when every
 * parameter is a name.
 */
export function readPatternParameters(
  params: readonly AST[],
  body: AST
): { params: Identifier[]; body: AST } | undefined {
  if (params.every(isIdentifierNode)) return undefined;
  const taken = namesIn(body);
  for (const p of params) namesIn(p, taken);
  const paths: Paths = new Map();
  const seen = new Set<string>();
  const names = params.map(p => {
    if (isIdentifierNode(p)) {
      claim(p, seen);
      return p;
    }
    const leaves = patternNames(p);
    const name = fresh(leaves.map(l => l.name.name).join('_'), taken);
    for (const leaf of leaves) {
      claim(leaf.name, seen);
      paths.set(leaf.name.name, { param: name, path: leaf.path });
    }
    const id = new IdentifierNode(name);
    return p.range ? setRange(id, p.range) : id;
  });
  return { params: names, body: substitute(body, paths) };
}

/** A name a definition's parameters give twice is an error, as in `f(x, x)`. */
function claim(name: Identifier, seen: Set<string>): void {
  if (seen.has(name.name)) {
    throw nameTwice(name.name, name.range ?? [0, 0]);
  }
  seen.add(name.name);
}

function fresh(base: string, taken: Set<string>): string {
  let name = base;
  for (let k = 1; taken.has(name); k++) name = `${base}_${k}`;
  taken.add(name);
  return name;
}

/** Every name in `ast`, read or bound: a parameter's name avoids them all. */
function namesIn(ast: AST, into = new Set<string>()): Set<string> {
  if (isIdentifierNode(ast)) into.add(ast.name);
  if (isCallExpressionNode(ast)) into.add(ast.callee.name);
  if (isAssignmentExpressionNode(ast)) into.add(ast.left.name);
  if (isDestructureNode(ast)) for (const n of patternNames(ast.pattern)) into.add(n.name.name);
  if (isBindingNode(ast)) into.add(ast.variable.name);
  if (isFunctionDefinitionNode(ast)) for (const p of ast.params) into.add(p.name);
  mapChildren(ast, child => {
    namesIn(child, into);
    return child;
  });
  return into;
}

/**
 * Each free use of a pattern name in `ast` read as its component,
 * `param[k]…`, at the use's source range. A comprehension, a sum or a
 * function that binds the name again hides it, as everywhere (D53 §3).
 */
function substitute(ast: AST, paths: Paths): AST {
  if (paths.size === 0) return ast;
  if (isIdentifierNode(ast)) {
    const at = paths.get(ast.name);
    if (!at) return ast;
    let out: AST = new IdentifierNode(at.param);
    for (const k of at.path) out = new IndexNode(out, createRealNode(k));
    const range = ast.range;
    if (range) {
      // Every node of `c_n[0]` stands for the `c` written there.
      const mark = (node: AST): void => {
        setRange(node, range);
        if (node instanceof IndexNode) {
          mark(node.object);
          setRange(node.index, range);
        }
      };
      mark(out);
    }
    return out;
  }
  const hidden = bound(ast);
  if (hidden.length > 0) {
    const inner = new Map(paths);
    for (const name of hidden) inner.delete(name);
    return mapChildren(ast, child => substitute(child, inner));
  }
  return mapChildren(ast, child => substitute(child, paths));
}

/** The names `ast` binds for its children. */
function bound(ast: AST): string[] {
  if (isFunctionDefinitionNode(ast)) return ast.params.map(p => p.name);
  if (isSetBuilderNode(ast) || isReduceNode(ast)) {
    const clauses = [
      ...(isSetBuilderNode(ast) ? ast.bindings : [ast.binding]),
      ...(ast.clauses ?? []),
    ];
    const out: string[] = [];
    for (const c of clauses) {
      if (isBindingNode(c)) out.push(c.variable.name);
      else if (isAssignmentExpressionNode(c)) out.push(c.left.name);
      else if (isDestructureNode(c)) for (const n of patternNames(c.pattern)) out.push(n.name.name);
    }
    return out;
  }
  return [];
}
