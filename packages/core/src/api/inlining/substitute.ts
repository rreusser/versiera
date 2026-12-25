/**
 * AST substitution for binding inlining.
 *
 * Two operations live here:
 *
 *   substituteIdentifier(ast, name, replacement)
 *     A pure tree walk that replaces every `Identifier(name)` with
 *     `replacement`. Used to bind formal parameters to call arguments.
 *
 *   inlineBindings(ast, bindings)
 *     Walks `ast` and replaces every reference to a binding's name with
 *     the binding's body. References take two forms:
 *       - bare identifier `b` for arity-0 bindings (`b := body`)
 *       - call expression `b(args)` for arity-N bindings (`b(p1,...,pN) := body`)
 *     Recursive bindings (a binding referring to itself directly or
 *     transitively) cause `inlineBindings` to throw — those need to be
 *     emitted as helpers, not inlined. That's a Stage 3 follow-up.
 *
 * All three walks respect scope: a function's parameters are locals in
 * its body, and a set-builder's or a sum's parameter in its element or
 * body; a local is never substituted.
 *
 * Free names in a binding's body keep their meaning when the body is
 * inlined (ticket 0229). The free names left in a resolved body are the
 * view axes, the complex variable, library names and host values. When
 * the body lands inside a function or set whose parameter has one of
 * those names, that parameter is renamed to a fresh
 * name first, so it cannot capture the body's name. The same holds when
 * an argument is substituted for a parameter under a body's own locals.
 */

import type { AST } from '../../parser/ast.js';
import {
  isCallExpressionNode,
  isIdentifierNode,
  isValueNode,
  isAssignmentExpressionNode,
  isFunctionDefinitionNode,
  isDestructureNode,
  patternNames,
  isSetBuilderNode,
  isBindingNode,
  isReduceNode,
  ReduceNode,
  SetBuilderNode,
  BindingNode,
  ArrayExpressionNode,
  CallExpressionNode,
  FunctionDefinitionNode,
  IdentifierNode,
} from '../../parser/ast.js';
import { mapChildren } from '../../parser/map-children.js';
import type { Binding } from './binding.js';

export { mapChildren };

/** Names that are local at a point in the tree, hiding outer definitions. */
type Locals = ReadonlySet<string>;

const NO_LOCALS: Locals = new Set();

/**
 * `mapChildren`, tracking local names: in a function definition the
 * parameters are local to the body, in a set-builder or a sum its
 * parameters to the element or body.
 */
function mapScoped(ast: AST, locals: Locals, transform: (child: AST, locals: Locals) => AST): AST {
  if (isFunctionDefinitionNode(ast)) {
    const inner = new Set(locals);
    for (const p of ast.params) inner.add(p.name);
    return new FunctionDefinitionNode(ast.name, ast.params, transform(ast.body, inner));
  }
  if (isSetBuilderNode(ast)) {
    // A set's parameters and the names its clauses define are local to
    // its element, its domains and its clauses (D53 §3, tickets 1344, 1378).
    const inner = clauseLocals(locals, ast.bindings, ast.clauses ?? []);
    const bindings = ast.bindings.map(
      b => new BindingNode(b.variable, transform(b.domain, inner), b.interval)
    );
    return new SetBuilderNode(
      transform(ast.element, inner),
      bindings,
      ast.ordered,
      ast.clauses?.map(c => transform(c, inner))
    );
  }
  if (isReduceNode(ast)) {
    // A sum's bound names are local to its body, its domain and its
    // clauses (D53 §3, §6).
    const more = ast.clauses ?? [];
    const inner = clauseLocals(locals, [ast.binding, ...more.filter(isBindingNode)], more);
    const binding = new BindingNode(ast.binding.variable, transform(ast.binding.domain, inner));
    return new ReduceNode(
      ast.operator,
      transform(ast.body, inner),
      binding,
      ast.clauses?.map(c => transform(c, inner))
    );
  }
  return mapChildren(ast, child => transform(child, locals));
}

/** `locals` and the names a comprehension's or a sum's clauses bind or define. */
function clauseLocals(
  locals: Locals,
  bindings: readonly BindingNode[],
  clauses: readonly AST[]
): Locals {
  const inner = new Set(locals);
  for (const b of bindings) inner.add(b.variable.name);
  for (const c of clauses) {
    if (isAssignmentExpressionNode(c)) inner.add(c.left.name);
    else if (isDestructureNode(c)) for (const n of patternNames(c.pattern)) inner.add(n.name.name);
  }
  return inner;
}

/**
 * Names read free in `ast`: identifiers and callees that no enclosing
 * block or function makes local.
 */
function freeNames(ast: AST, locals: Locals = NO_LOCALS, into = new Set<string>()): Set<string> {
  if (isIdentifierNode(ast)) {
    if (!locals.has(ast.name)) into.add(ast.name);
    return into;
  }
  if (isCallExpressionNode(ast) && isIdentifierNode(ast.callee) && !locals.has(ast.callee.name)) {
    into.add(ast.callee.name);
  }
  mapScoped(ast, locals, (child, inner) => {
    freeNames(child, inner, into);
    return child;
  });
  return into;
}

/** Every name in `ast`, binding sites included. Fresh names avoid these. */
function allNames(ast: AST, into = new Set<string>()): Set<string> {
  if (isIdentifierNode(ast)) {
    into.add(ast.name);
    return into;
  }
  if (isCallExpressionNode(ast) && isIdentifierNode(ast.callee)) into.add(ast.callee.name);
  if (isAssignmentExpressionNode(ast)) into.add(ast.left.name);
  if (isFunctionDefinitionNode(ast)) for (const p of ast.params) into.add(p.name);
  if (isBindingNode(ast)) into.add(ast.variable.name);
  if (isDestructureNode(ast)) for (const n of patternNames(ast.pattern)) into.add(n.name.name);
  mapChildren(ast, child => {
    allNames(child, into);
    return child;
  });
  return into;
}

/** Whether `ast` binds (as a definition or a parameter) any name in `names`. */
function bindsAny(ast: AST, names: ReadonlySet<string>): boolean {
  if (isIdentifierNode(ast) || isValueNode(ast)) return false;
  if (isAssignmentExpressionNode(ast) && ast.operator === ':=' && names.has(ast.left.name)) {
    return true;
  }
  if (isFunctionDefinitionNode(ast)) {
    if (names.has(ast.name.name) || ast.params.some(p => names.has(p.name))) return true;
  }
  if (isBindingNode(ast) && names.has(ast.variable.name)) return true;
  if (isDestructureNode(ast) && patternNames(ast.pattern).some(n => names.has(n.name.name))) {
    return true;
  }
  let found = false;
  mapChildren(ast, child => {
    found ||= bindsAny(child, names);
    return child;
  });
  return found;
}

function freshName(base: string, taken: Set<string>): string {
  let n = 1;
  while (taken.has(`${base}_${n}`)) n++;
  const name = `${base}_${n}`;
  taken.add(name);
  return name;
}

/**
 * Rename every free use of `from` (identifier or callee) to `to`,
 * respecting shadowing by inner functions and sets.
 */
function renameFree(ast: AST, from: string, to: string, locals: Locals = NO_LOCALS): AST {
  if (locals.has(from)) return ast;
  if (isIdentifierNode(ast)) return ast.name === from ? new IdentifierNode(to) : ast;
  if (isCallExpressionNode(ast) && isIdentifierNode(ast.callee) && ast.callee.name === from) {
    return new CallExpressionNode(
      new IdentifierNode(to),
      ast.args.map(a => renameFree(a, from, to, locals))
    );
  }
  return mapScoped(ast, locals, (child, inner) => renameFree(child, from, to, inner));
}

/**
 * Rename every parameter in `ast` whose
 * name is in `avoid` to a fresh name not in `taken` (ticket 0229), so
 * that a term with free names `avoid` can be placed anywhere in `ast`
 * without one of its names being captured. Returns `ast` itself when
 * nothing needs renaming.
 */
function avoidCapture(ast: AST, avoid: ReadonlySet<string>, taken: Set<string>): AST {
  if (avoid.size === 0 || !bindsAny(ast, avoid)) return ast;
  if (isFunctionDefinitionNode(ast)) {
    let body = ast.body;
    const params = ast.params.map(p => {
      if (!avoid.has(p.name)) return p;
      const to = freshName(p.name, taken);
      body = renameFree(body, p.name, to);
      return new IdentifierNode(to);
    });
    return new FunctionDefinitionNode(ast.name, params, avoidCapture(body, avoid, taken));
  }
  if (isSetBuilderNode(ast)) {
    // Rename a parameter that would capture, in the element and in the
    // domains, which see it too (D53 §3, ticket 1378).
    let element = ast.element;
    let domains = ast.bindings.map(b => b.domain);
    let clauses = ast.clauses ?? [];
    const variables = ast.bindings.map(b => {
      if (!avoid.has(b.variable.name)) return b.variable;
      const to = freshName(b.variable.name, taken);
      element = renameFree(element, b.variable.name, to);
      domains = domains.map(d => renameFree(d, b.variable.name, to));
      clauses = clauses.map(c => renameFree(c, b.variable.name, to));
      return new IdentifierNode(to);
    });
    const bindings = ast.bindings.map(
      (b, k) => new BindingNode(variables[k], avoidCapture(domains[k], avoid, taken), b.interval)
    );
    return new SetBuilderNode(
      avoidCapture(element, avoid, taken),
      bindings,
      ast.ordered,
      clauses.map(c => avoidCapture(c, avoid, taken))
    );
  }
  return mapChildren(ast, child => avoidCapture(child, avoid, taken));
}

/**
 * Make `ast` safe to receive `term` anywhere: rename the locals of `ast`
 * that would capture a free name of `term`. `bound` are names of `term`
 * that the caller binds itself (a binding's parameters).
 */
function makeRoomFor(ast: AST, term: AST, bound: Locals = NO_LOCALS): AST {
  const avoid = freeNames(term, bound);
  if (avoid.size === 0 || !bindsAny(ast, avoid)) return ast;
  return avoidCapture(ast, avoid, allNames(term, allNames(ast, new Set(avoid))));
}

/**
 * Replace every `Identifier(name)` in `ast` with `replacement`, except
 * where a function, set or sum makes `name` local.
 *
 * Pure: never mutates the input AST.
 */
export function substituteIdentifier(
  ast: AST,
  name: string,
  replacement: AST,
  locals: Locals = NO_LOCALS
): AST {
  // A local of `ast` must not capture a free name of the replacement.
  return substituteWalk(makeRoomFor(ast, replacement), name, replacement, locals);
}

/**
 * Replace every free `Identifier(name)` in `ast` with
 * `replacements.get(name)`, for all names in one walk (ticket 0243).
 * A replacement is never visited again, so a name inside one argument
 * is not rewritten by another parameter.
 */
function substituteSimultaneous(ast: AST, replacements: ReadonlyMap<string, AST>): AST {
  // A local of `ast` must not capture a free name of any replacement.
  const room = makeRoomFor(ast, new ArrayExpressionNode([...replacements.values()]));
  return substituteManyWalk(room, replacements, NO_LOCALS);
}

function substituteManyWalk(ast: AST, replacements: ReadonlyMap<string, AST>, locals: Locals): AST {
  if (isIdentifierNode(ast)) {
    return locals.has(ast.name) ? ast : (replacements.get(ast.name) ?? ast);
  }
  return mapScoped(ast, locals, (child, inner) => substituteManyWalk(child, replacements, inner));
}

function substituteWalk(ast: AST, name: string, replacement: AST, locals: Locals): AST {
  if (locals.has(name)) return ast;
  if (isIdentifierNode(ast)) {
    return ast.name === name ? replacement : ast;
  }
  return mapScoped(ast, locals, (child, inner) => substituteWalk(child, name, replacement, inner));
}

/**
 * Inline a single binding into an AST, replacing every reference to
 * `binding.name` (bare-id for arity-0, call-expression for arity-N)
 * with the appropriately-substituted body.
 *
 * Calls with the wrong arity are left alone (the semantic analyzer
 * should catch arity mismatches separately).
 *
 * `excludeNames` blocks recursion — when this binding's body refers
 * to itself, the recursive reference is left as-is so the helper-emit
 * path (Stage 3.x) can handle it.
 */
function inlineOne(
  ast: AST,
  binding: Binding,
  excludeNames: Set<string>,
  locals: Locals = NO_LOCALS
): AST {
  // A local of the same name hides the binding for the rest of its scope.
  if (locals.has(binding.name)) return ast;
  // Arity-0: bare identifier reference.
  if (binding.params.length === 0 && isIdentifierNode(ast) && ast.name === binding.name) {
    return excludeNames.has(binding.name) ? ast : binding.body;
  }
  // Arity-N: call expression with matching arity.
  if (
    binding.params.length > 0 &&
    isCallExpressionNode(ast) &&
    isIdentifierNode(ast.callee) &&
    ast.callee.name === binding.name &&
    ast.args.length === binding.params.length &&
    !excludeNames.has(binding.name)
  ) {
    // First inline within each argument (so nested calls collapse).
    const inlinedArgs = ast.args.map(a => inlineOne(a, binding, excludeNames, locals));
    // Then substitute params → args in the body, all at once (ticket
    // 0243): one at a time, `f(a, b) := a - b` called as `f(b, 1)`
    // would put `b` for `a`, then rewrite that `b` as the second
    // parameter.
    const replacements = new Map<string, AST>();
    binding.params.forEach((p, i) => replacements.set(p.name, inlinedArgs[i]));
    return substituteSimultaneous(binding.body, replacements);
  }
  return mapScoped(ast, locals, (child, inner) => inlineOne(child, binding, excludeNames, inner));
}

/**
 * Collect the names of all bindings referenced by `ast` (bare-id for
 * arity-0 bindings, call-form for arity-N).
 *
 * Used to build the binding dependency graph for topological resolution.
 */
function collectBindingReferences(
  ast: AST,
  bindings: Map<string, Binding>,
  into: Set<string>,
  locals: Locals = NO_LOCALS
): void {
  if (isIdentifierNode(ast)) {
    const b = locals.has(ast.name) ? undefined : bindings.get(ast.name);
    if (b && b.params.length === 0) into.add(ast.name);
    return;
  }
  if (isCallExpressionNode(ast)) {
    if (isIdentifierNode(ast.callee) && !locals.has(ast.callee.name)) {
      const b = bindings.get(ast.callee.name);
      if (b && b.params.length > 0 && ast.args.length === b.params.length) {
        into.add(ast.callee.name);
      }
    }
    for (const arg of ast.args) collectBindingReferences(arg, bindings, into, locals);
    return;
  }
  if (isValueNode(ast)) return;
  // For every other compound node, recurse via the scope-aware walk.
  mapScoped(ast, locals, (child, inner) => {
    collectBindingReferences(child, bindings, into, inner);
    return child;
  });
}

/**
 * Topologically sort `bindings` by the references graph: a binding
 * appears after every binding it references.
 *
 * Cycles (mutual recursion across bindings) trigger an error. Pure
 * self-reference inside a body (e.g. `f(x) := f(x - 1)`) doesn't
 * trigger the cycle detector because `inlineOne` treats self-references
 * as opaque — they just don't get substituted further. Helper-emit
 * (Stage 3 follow-up) is the proper path for those.
 */
function topoSortBindings(
  bindings: Map<string, Binding>,
  references: Map<string, Set<string>>
): string[] {
  const order: string[] = [];
  const visited = new Set<string>();
  const onStack = new Set<string>();

  function visit(name: string): void {
    if (visited.has(name)) return;
    if (onStack.has(name)) {
      throw new Error(
        `inlineBindings: cycle in binding references involving '${name}'; ` +
          `helper emission is required for recursive bindings (Stage 3 follow-up).`
      );
    }
    onStack.add(name);
    for (const ref of references.get(name) ?? []) {
      // Self-reference is allowed at this layer — the binding just
      // can't be fully inlined into itself, which inlineOne handles
      // by leaving the self-call in place.
      if (ref === name) continue;
      visit(ref);
    }
    onStack.delete(name);
    visited.add(name);
    order.push(name);
  }

  for (const name of bindings.keys()) visit(name);
  return order;
}

function paramNames(b: Binding): Locals {
  return new Set(b.params.map(p => p.name));
}

/**
 * Inline a set of bindings into an AST.
 *
 * Bindings are resolved in topological order: a binding's body is
 * inlined with respect to every binding it references *before* the
 * binding is itself inlined into the user AST. This handles the
 * common cases naturally:
 *   - `b := 2; f(x) := x + b; user: f(3)` → `3 + 2`
 *   - diamond shapes (multiple bindings referencing the same leaf)
 *     don't trigger spurious recursion errors.
 *
 * Cycles across bindings (mutual recursion) throw. Pure self-recursion
 * (`f(x) := f(x - 1)`) doesn't throw — the recursive call simply isn't
 * substituted, and the result is partial. Helper emission is the proper
 * fix and lands as a Stage 3 follow-up.
 *
 * @throws Error on cyclic binding references.
 */
export function inlineBindings(ast: AST, bindings: Map<string, Binding>): AST {
  // 1. Build the reference graph: name → set of binding names it references.
  const references = new Map<string, Set<string>>();
  for (const [name, b] of bindings) {
    const refs = new Set<string>();
    collectBindingReferences(b.body, bindings, refs, paramNames(b));
    references.set(name, refs);
  }

  // 2. Topological order. Cycles across bindings throw.
  const order = topoSortBindings(bindings, references);

  // 3. Resolve each binding's body in topo order. By the time we
  //    reach `name`, every binding it references is already in
  //    `resolved` and we can use those fully-inlined forms.
  const resolved = new Map<string, Binding>();
  for (const name of order) {
    const b = bindings.get(name)!;
    let { body, params } = b;
    for (const ref of references.get(name) ?? []) {
      if (ref === name) continue; // self-reference — leave alone
      const inner = resolved.get(ref)!;
      // A parameter must not capture a name the definition reads:
      // `g := x` in `f(x) := x + g` is the outer `x`.
      const free = freeNames(inner.body, paramNames(inner));
      params = params.map(p => {
        if (!free.has(p.name)) return p;
        const taken = allNames(body, allNames(inner.body, new Set(params.map(q => q.name))));
        const to = freshName(p.name, taken);
        body = renameFree(body, p.name, to);
        return new IdentifierNode(to);
      });
      body = makeRoomFor(body, inner.body, paramNames(inner));
      // A parameter hides a definition of its name.
      body = inlineOne(body, inner, new Set(), new Set(params.map(p => p.name)));
    }
    resolved.set(name, { name, params, body });
  }

  // 4. Apply each binding (with resolved body) to the user AST.
  let result = ast;
  for (const name of bindings.keys()) {
    const b = resolved.get(name)!;
    result = makeRoomFor(result, b.body, paramNames(b));
    result = inlineOne(result, b, new Set());
  }
  return result;
}
