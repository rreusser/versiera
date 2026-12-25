/**
 * An interval written in two parts (D68 L5, ticket 2786):
 * `{ (t, t^2) : 0 <= t, t <= 1 }`, with `,` or `&&` between them, binds
 * `t` as `0 <= t <= 1` does.
 *
 * That holds only where nothing else gives `t` a value: where a cell, the
 * view or the comprehension defines it, each part is a condition, as in
 * `{ (x, y) : x > -1, x < 1 }` with the axis `x`. So it is read here, when
 * the definition's names are known, and not by the parser.
 *
 * A name is a candidate when the element or a definition clause reads it;
 * any other undefined name is a parameter somebody forgot
 * (`{ (k, 1) : k in 1..9, k < n }`). The first lower and the first upper
 * end bind, and what is left is a condition. A candidate with one end is
 * reported, since the other is what is missing.
 */

import type { AST } from '../parser/ast.js';
import {
  BindingNode,
  RangeNode,
  SetBuilderNode,
  isAssignmentExpressionNode,
  isBindingNode,
  isComparisonNode,
  isDestructureNode,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isLogicalAndNode,
  isReduceNode,
  isSetBuilderNode,
  isValueNode,
  patternNames,
  setRange,
} from '../parser/ast.js';
import { mapChildren } from '../parser/map-children.js';
import type { SourceRange } from './input.js';

/** A name with one end: which one it has, and where. */
export interface OneEnd {
  name: string;
  has: 'lower' | 'upper';
  range?: SourceRange;
}

interface End {
  name: string;
  side: 'lower' | 'upper';
  value: AST;
  open: boolean;
  variable: BindingNode['variable'];
}

/** The ends a comparison may give: `t <= s` is an upper end of `t` and a lower one of `s`. */
function endsOf(c: AST): End[] {
  if (!isComparisonNode(c) || !/^[<>]=?$/.test(c.operator)) return [];
  const up = c.operator[0] === '<';
  const open = c.operator.length === 1;
  const out: End[] = [];
  const see = (e: AST, value: AST, side: End['side']) => {
    if (isIdentifierNode(e) && !e.name.startsWith('@')) {
      out.push({ name: e.name, side, value, open, variable: e });
    }
  };
  see(c.left, c.right, up ? 'upper' : 'lower');
  see(c.right, c.left, up ? 'lower' : 'upper');
  return out;
}

function reads(ast: AST, name: string): boolean {
  if (isIdentifierNode(ast)) return ast.name === name;
  if (isValueNode(ast)) return false;
  let found = false;
  mapChildren(ast, child => {
    found ||= reads(child, name);
    return child;
  });
  return found;
}

/** The names a comprehension's or a sum's clauses bind or define. */
function clauseNames(clauses: readonly AST[]): string[] {
  return clauses.flatMap(c =>
    isBindingNode(c)
      ? [c.variable.name]
      : isDestructureNode(c)
        ? patternNames(c.pattern).map(n => n.name.name)
        : isAssignmentExpressionNode(c)
          ? [c.left.name]
          : []
  );
}

/** `ast` with every interval in two parts a binding; `ast` itself when it has none. */
export function bindHalves(
  ast: AST,
  isDefined: (name: string) => boolean
): { ast: AST; oneEnd: OneEnd[] } {
  const oneEnd: OneEnd[] = [];

  const visit = (node: AST, scope: ReadonlySet<string>): AST => {
    if (isIdentifierNode(node) || isValueNode(node)) return node;
    let out = node;
    let inner = scope;
    if (isSetBuilderNode(node)) {
      out = bind(node, scope);
      const { bindings, clauses = [] } = out as SetBuilderNode;
      inner = new Set([...scope, ...clauseNames([...bindings, ...clauses])]);
    } else if (isReduceNode(node)) {
      inner = new Set([...scope, ...clauseNames([node.binding, ...(node.clauses ?? [])])]);
    } else if (isFunctionDefinitionNode(node)) {
      inner = new Set([...scope, ...node.params.map(p => p.name)]);
    }
    let changed = false;
    const mapped = mapChildren(out, child => {
      const next = visit(child, inner);
      changed ||= next !== child;
      return next;
    });
    return changed ? mapped : out;
  };

  const bind = (node: SetBuilderNode, scope: ReadonlySet<string>): SetBuilderNode => {
    const clauses = node.clauses ?? [];
    const taken = new Set([...scope, ...clauseNames([...node.bindings, ...clauses])]);
    const defined = clauses.flatMap(c =>
      isAssignmentExpressionNode(c) || isDestructureNode(c) ? [c.right] : []
    );
    const parts = clauses.flatMap(c => (isLogicalAndNode(c) && !c.chain ? c.terms : [c]));
    const used = new Set<AST>();
    const added: BindingNode[] = [];
    const candidates = new Set(parts.flatMap(p => endsOf(p).map(e => e.name)));
    for (const name of candidates) {
      if (taken.has(name) || isDefined(name)) continue;
      if (![node.element, ...defined].some(e => reads(e, name))) continue;
      const end = (side: End['side']) => {
        for (const part of parts) {
          if (used.has(part)) continue;
          const found = endsOf(part).find(e => e.name === name && e.side === side);
          if (found) return { part, ...found };
        }
        return undefined;
      };
      const lower = end('lower');
      const upper = end('upper');
      if (!lower || !upper) {
        const only = lower ?? upper;
        if (only) {
          const range = only.part.range as SourceRange | undefined;
          oneEnd.push({ name, has: only.side, ...(range ? { range } : {}) });
        }
        continue;
      }
      used.add(lower.part).add(upper.part);
      const first = parts.indexOf(lower.part) < parts.indexOf(upper.part) ? lower : upper;
      const binding = new BindingNode(first.variable, new RangeNode(lower.value, upper.value), {
        openStart: lower.open,
        openEnd: upper.open,
      });
      const range = first.part.range;
      added.push(range ? setRange(binding, range) : binding);
    }
    if (added.length === 0) return node;
    // The clauses' order is the product's order (D53 §4).
    const at = (n: AST) => n.range?.[0] ?? 0;
    const bindings = [...node.bindings, ...added].sort((a, b) => at(a) - at(b));
    const rest = clauses.flatMap(c => {
      if (!(isLogicalAndNode(c) && !c.chain)) return used.has(c) ? [] : [c];
      return c.terms.some(t => used.has(t)) ? c.terms.filter(t => !used.has(t)) : [c];
    });
    const out = new SetBuilderNode(node.element, bindings, node.ordered, rest);
    if (node.range) setRange(out, node.range);
    Object.defineProperty(out, 'written', { value: node, enumerable: false });
    return out;
  };

  return { ast: visit(ast, new Set()), oneEnd };
}
