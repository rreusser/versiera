/**
 * `diff(f)` and `grad(f)` (ticket 2196): functions that take a function,
 * written by its name (D52 §4), and return one. `diff(f)` is the
 * derivative of a function of one variable; `grad(f)` is the function
 * returning the n partial derivatives of a function of n variables.
 *
 * `elaborate` applies `f` to a fresh symbol, differentiates the
 * expression it inlines to (`differentiate`, forward mode over the IR),
 * and puts the argument in the symbol's place. So the phases after it
 * see an ordinary expression, and a second derivative is the same step
 * taken twice. Each operation's rule is the registry's (`derivatives.ts` in `@versiera/mathlib`).
 *
 * A name for one, `fp := diff(f)`, is read as the function
 * `fp(x) := diff(f) applied to x` (`nameDerivatives`), so it is called,
 * passed and differentiated like any function.
 */

import { DERIVATIVE_NAMES } from '../registry/drawing-names.js';
import type { DerivativeRule } from '@versiera/mathlib';
import type { AST } from '../parser/ast.js';
import {
  CallExpressionNode,
  FunctionDefinitionNode,
  IdentifierNode,
  isCallExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isIdentifierNode,
  isPowerNode,
  isProductNode,
  isSumNode,
  isValueNode,
  setRange,
} from '../parser/ast.js';
import { isComplexValue, isRealValue } from '../values/main.js';
import { parseRecovering } from '../parser/recover.js';
import { callArguments, children, longChain, pickList } from './ir.js';
import type { ComparisonOperator, Node } from './ir.js';
import type { Scalar, SymbolId } from './symbols.js';

export { DERIVATIVE_NAMES };

export type DerivativeName = (typeof DERIVATIVE_NAMES)[number];

export function isDerivativeName(name: string): name is DerivativeName {
  return (DERIVATIVE_NAMES as readonly string[]).includes(name);
}

/** How the docs and messages write each call. */
export const DERIVATIVE_USAGE: Record<DerivativeName, string> = {
  diff: 'diff(f)',
  grad: 'grad(f)',
};

/**
 * The callee of `nameDerivatives`' bodies: its first argument is a call
 * of `diff` or `grad`, applied to the rest. No identifier can spell it.
 */
export const APPLY_NAME = 'diff$apply';

export const DERIVATIVE_MESSAGES = {
  arity: (name: DerivativeName, n: number) =>
    `\`${DERIVATIVE_USAGE[name]}\` takes one argument, a function written by its name, not ${n}; ` +
    'name what it returns, `g := ' +
    `${DERIVATIVE_USAGE[name]}\`, and call that, \`g(x)\``,
  bare: (text: string) =>
    `\`${text}\` is a function; name it, \`g := ${text}\`, and call it with arguments, \`g(x)\``,
  notFunction: (name: DerivativeName, text: string) =>
    `\`${name}\` takes a function, written by its name, and \`${text}\` is not one`,
  variables: (fn: string, n: number) =>
    `\`diff\` takes a function of one variable, and ${fn} has ${n}; \`grad(${fn})\` returns its ${n} partial derivatives`,
  single: (fn: string) =>
    `\`grad\` takes a function of two variables or more, and ${fn} has one; write \`diff(${fn})\``,
  applied: (text: string, n: number, given: number) =>
    `\`${text}\` takes ${n} argument${n === 1 ? '' : 's'}, not ${given}`,
  boolean: (fn: string) => `${fn} gives true or false, which has no derivative`,
  complex: (fn: string, by: string, text: string) =>
    `${fn} has no derivative at a complex number, as it reads ${by}, and \`${text}\` is complex; ` +
    'call it with a real number',
} as const;

// ---- Naming a derivative ---------------------------------------------------

type Named = { kind: string; name?: string; params?: readonly string[]; body?: AST };

/**
 * The function definition a cell `name := diff(f)` stands for, or
 * undefined when `body` is not a derivative. `forms` are the program's
 * statements; `arity` counts the arguments of a library function.
 */
export function derivativeDefinition(
  name: string,
  nameRange: readonly [number, number] | undefined,
  body: AST,
  forms: readonly (Named | null)[],
  arity: (name: string) => number | undefined
): FunctionDefinitionNode | undefined {
  const derivative = (ast: AST): { name: DerivativeName; of: AST } | undefined => {
    const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
    if (!isCallExpressionNode(inner) || inner.args.length !== 1) return undefined;
    const callee = inner.callee.name;
    if (!isDerivativeName(callee)) return undefined;
    // A cell that defines `diff` is used instead, as everywhere.
    if (forms.some(f => f?.name === callee)) return undefined;
    return { name: callee, of: inner.args[0] };
  };
  if (!derivative(body)) return undefined;
  const paramsOf = (ast: AST, seen: ReadonlySet<string>): readonly string[] | undefined => {
    const d = derivative(ast);
    if (d) return paramsOf(d.of, seen);
    const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
    if (!isIdentifierNode(inner) || seen.has(inner.name)) return undefined;
    const form = forms.find(f => f?.name === inner.name);
    if (form?.params) return form.params;
    if (form?.body) return paramsOf(form.body, new Set([...seen, inner.name]));
    const n = form ? undefined : arity(inner.name);
    if (n === undefined) return undefined;
    return n === 1 ? ['x'] : Array.from({ length: n }, (_, k) => `x${k + 1}`);
  };
  const params = paramsOf(body, new Set([name]));
  if (!params) return undefined;
  const id = (text: string) => new IdentifierNode(text);
  const apply = new CallExpressionNode(id(APPLY_NAME), [body, ...params.map(id)]);
  const named = id(name);
  return new FunctionDefinitionNode(
    nameRange ? setRange(named, [nameRange[0], nameRange[1]]) : named,
    params.map(id),
    body.range ? setRange(apply, body.range) : apply
  );
}

// ---- Rules -----------------------------------------------------------------

const ruleAsts = new Map<string, AST>();

/** A rule's text, parsed once. */
export function ruleAst(rule: DerivativeRule): AST {
  let ast = ruleAsts.get(rule.tangent);
  if (!ast) {
    const parsed = parseRecovering(rule.tangent).ast;
    if (!parsed) throw new Error(`the derivative rule \`${rule.tangent}\` does not parse`);
    ast = isExpressionStatementNode(parsed) ? parsed.expression : parsed;
    ruleAsts.set(rule.tangent, ast);
  }
  return ast;
}

/** The operations a rule calls. */
export function ruleCalls(rule: DerivativeRule): readonly string[] {
  return [...namesIn(rule).calls];
}

/** The arguments and derivatives a rule reads: `x`, `dx`, …. */
const ruleNames = (rule: DerivativeRule): ReadonlySet<string> => namesIn(rule).reads;

function namesIn(rule: DerivativeRule): { calls: Set<string>; reads: Set<string> } {
  const calls = new Set<string>();
  const reads = new Set<string>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    const n = v as AST;
    if (isCallExpressionNode(n)) {
      if (n.callee.name !== 'if') calls.add(n.callee.name);
      return n.args.forEach(walk);
    }
    if (isIdentifierNode(n)) reads.add(n.name);
    for (const child of Object.values(n)) walk(child);
  };
  walk(ruleAst(rule));
  return { calls, reads };
}

const VALUES = ['x', 'y', 'u'];

// ---- The transform ---------------------------------------------------------

/** What cannot be differentiated: the call site makes it a diagnostic. */
export class NoDerivative extends Error {
  constructor(
    readonly why: 'rule' | 'loop' | 'boolean',
    readonly what: string
  ) {
    super(what);
  }
}

export type DerivativeBody =
  | { op: 'literal'; value: Scalar }
  | { op: 'sum' | 'product' | 'power' | 'pick'; terms: readonly Node<object>[] }
  | { op: 'and' | 'or'; terms: readonly Node<object>[] }
  | { op: 'call'; fn: SymbolId; args: readonly Node<object>[] }
  | { op: 'list'; members: readonly Node<object>[] }
  | { op: 'compare'; cmp: ComparisonOperator; left: Node<object>; right: Node<object> }
  | (Omit<Extract<Node<object>, { op: 'reduce' }>, 'id' | 'origin' | 'hash' | 'ann'> & {
      op: 'reduce';
    });

export interface DerivativeContext {
  /** A new node. */
  make(body: DerivativeBody): Node<object>;
  /** The symbol of a registered operation. */
  fn(name: string): SymbolId;
  nameOf(symbol: SymbolId): string;
  ruleOf(name: string): DerivativeRule | undefined;
  /** Told of each operation whose rule holds along a real variable alone. */
  alongReal(name: string): void;
  /**
   * What a reference to a definition stands for, differentiated in its
   * place. `elaborate` has put every body in place already.
   */
  bodyOf?(symbol: SymbolId): Node<object> | undefined;
}

/**
 * The longest sum a derivative's sum opens into itself (ticket 2746). The
 * derivatives it is for have a handful of terms.
 */
const OPENED_MAX = 64;

const real = (n: Node<object>): number | undefined =>
  n.op === 'literal' && typeof n.value === 'number' ? n.value : undefined;

/** The derivative of `root` in `symbol`. */
export function differentiate(
  root: Node<object>,
  symbol: SymbolId,
  ctx: DerivativeContext
): Node<object> {
  const { make } = ctx;
  const num = (value: number) => make({ op: 'literal', value });
  const zero = num(0);
  const isZero = (n: Node<object>) => real(n) === 0;

  // The arithmetic the rules are written in. A term whose factor is 0 is
  // left out even where the other has no value. A sum is kept flat and
  // its like terms are added, and a product's factors are kept in one
  // order with a repeated factor as a power (ticket 2746): the product
  // rule gives the same term from more than one factor, and a derivative
  // taken again of a result that still held each copy doubled at every
  // step, where the n-th derivative of `sin(x^2)` is n + 1 terms.
  const sum = (terms: readonly Node<object>[]): Node<object> => {
    const flat: Node<object>[] = [];
    for (const t of terms) {
      // A sum inside is opened while it is short: a long one is another
      // expression's whole value (a chain of names that each add a term),
      // and copying it into each sum that reads it would be n² terms.
      if (t.op === 'sum' && t.terms.length <= OPENED_MAX) flat.push(...t.terms);
      else if (!isZero(t)) flat.push(t);
    }
    // Each term as a coefficient and the factors it multiplies, by those
    // factors in any order.
    interface Like {
      coefficient: number;
      rest: readonly Node<object>[];
      written: Node<object>[];
    }
    const like = new Map<string, Like>();
    for (const t of flat) {
      const value = real(t);
      const lead = t.op === 'product' ? real(t.terms[0]) : undefined;
      const rest =
        value !== undefined
          ? []
          : t.op !== 'product'
            ? [t]
            : lead === undefined
              ? t.terms
              : t.terms.slice(1);
      const coefficient = value ?? lead ?? 1;
      const key =
        rest.length === 1
          ? rest[0].hash
          : rest
              .map(r => r.hash)
              .sort()
              .join('*');
      const seen = like.get(key);
      if (seen) {
        seen.coefficient += coefficient;
        seen.written.push(t);
      } else like.set(key, { coefficient, rest, written: [t] });
    }
    const out: Node<object>[] = [];
    for (const { coefficient, rest, written } of like.values()) {
      if (written.length === 1) out.push(written[0]);
      else if (rest.length === 0) {
        if (coefficient !== 0) out.push(num(coefficient));
      }
      // `u - u` keeps what it was where `u` may have no value: the
      // simplifier, which knows, decides.
      else if (coefficient === 0) out.push(...written);
      else if (coefficient !== 1) {
        out.push(make({ op: 'product', terms: [num(coefficient), ...rest] }));
      } else out.push(rest.length === 1 ? rest[0] : make({ op: 'product', terms: rest }));
    }
    if (out.length === 0) return zero;
    if (out.length === 1) return out[0];
    return make({ op: 'sum', terms: out });
  };
  const product = (factors: readonly Node<object>[]): Node<object> => {
    if (factors.some(isZero)) return zero;
    let coefficient = 1;
    // By base: `u * u^2` is `u^3`. Whole exponents only, as the simplifier merges them.
    const bases = new Map<string, { base: Node<object>; power: number; written: Node<object>[] }>();
    for (const f of factors.flatMap(f => (f.op === 'product' ? f.terms : [f]))) {
      const value = real(f);
      if (value !== undefined) {
        coefficient *= value;
        continue;
      }
      const whole =
        f.op === 'power' && f.terms.length === 2 && Number.isInteger(real(f.terms[1]))
          ? { base: f.terms[0], power: real(f.terms[1])! }
          : { base: f, power: 1 };
      const { base, power } = whole;
      const seen = bases.get(base.hash);
      if (seen) {
        seen.power += power;
        seen.written.push(f);
      } else bases.set(base.hash, { base, power, written: [f] });
    }
    if (coefficient === 0) return zero;
    const rest: Node<object>[] = [];
    // In the order of the bases' hashes, so that two terms with the same
    // factors are the same term.
    for (const key of [...bases.keys()].sort()) {
      const { base, power: e, written } = bases.get(key)!;
      if (written.length === 1) rest.push(written[0]);
      // `u / u` keeps its factors: 1 only where `u` has a value and is not 0.
      else if (e === 0) rest.push(...written);
      else rest.push(e === 1 ? base : make({ op: 'power', terms: [base, num(e)] }));
    }
    const all = coefficient === 1 ? rest : [num(coefficient), ...rest];
    if (all.length === 0) return num(1);
    if (all.length === 1) return all[0];
    return make({ op: 'product', terms: all });
  };
  const power = (base: Node<object>, exponent: Node<object>): Node<object> => {
    const e = real(exponent);
    if (e === 0) return num(1);
    if (e === 1) return base;
    return make({ op: 'power', terms: [base, exponent] });
  };
  const pick = (c: Node<object>, yes: Node<object>, no: Node<object>): Node<object> =>
    isZero(yes) && isZero(no) ? zero : make({ op: 'pick', terms: [c, no, yes] });

  /** A rule's expression at `args`, whose derivatives are `ds`. */
  const applyRule = (
    name: string,
    args: readonly Node<object>[],
    ds: readonly Node<object>[]
  ): Node<object> => {
    const rule = ctx.ruleOf(name);
    if (!rule || args.length > VALUES.length) throw new NoDerivative('rule', name);
    const inRule = ruleNames(rule);
    const missing = ds.findIndex((dk, k) => !isZero(dk) && !inRule.has(`d${VALUES[k]}`));
    if (missing >= 0) throw new NoDerivative('rule', `${name} in its argument ${missing + 1}`);
    if (rule.alongReal) ctx.alongReal(name);
    const names = new Map<string, Node<object>>([['pi', num(Math.PI)]]);
    args.forEach((a, k) => {
      names.set(VALUES[k], a);
      names.set(`d${VALUES[k]}`, ds[k]);
    });
    const build = (ast: AST): Node<object> => {
      if (isValueNode(ast) && isRealValue(ast.value)) return num(ast.value.value);
      if (isValueNode(ast) && isComplexValue(ast.value)) {
        const { re, im } = ast.value;
        return make({ op: 'literal', value: { re, im } });
      }
      if (isIdentifierNode(ast)) {
        const n = names.get(ast.name);
        if (n) return n;
      }
      if (isSumNode(ast)) return sum(ast.terms.map(build));
      if (isProductNode(ast)) return product(lazily(ast.factors));
      if (isPowerNode(ast)) return ast.terms.map(build).reduceRight((e, b) => power(b, e));
      if (isComparisonNode(ast)) {
        const cmp = ast.operator as ComparisonOperator;
        return make({ op: 'compare', cmp, left: build(ast.left), right: build(ast.right) });
      }
      if (isCallExpressionNode(ast)) {
        if (ast.callee.name === 'if') {
          const [c, yes, no] = ast.args.map(build);
          return pick(c, yes, no);
        }
        const inner = ast.args.map(build);
        // `re(0)`, `conj(0)`: each rule that calls one is linear in it.
        if (['re', 'im', 'conj'].includes(ast.callee.name) && isZero(inner[0])) return zero;
        return make({ op: 'call', fn: ctx.fn(ast.callee.name), args: inner });
      }
      throw new Error(`the derivative rule of ${name} has a part with no meaning`);
    };
    /** Factors, none built past one that is 0. */
    const lazily = (factors: readonly AST[]): Node<object>[] => {
      const bare = factors.map(f => (isIdentifierNode(f) ? build(f) : undefined));
      if (bare.some(b => b && isZero(b))) return [zero];
      return factors.map((f, k) => bare[k] ?? build(f));
    };
    return build(ruleAst(rule));
  };

  const bodyOf = (n: Node<object>): Node<object> | undefined =>
    n.op === 'ref' && n.symbol !== symbol ? ctx.bodyOf?.(n.symbol) : undefined;

  const reads = new Map<Node<object>, boolean>();
  /** Whether `n` reads the variable. */
  const varies = (n: Node<object>): boolean => {
    let r = reads.get(n);
    if (r === undefined) {
      const body = bodyOf(n);
      r =
        n.op === 'ref'
          ? n.symbol === symbol || (body !== undefined && varies(body))
          : children(n).some(varies);
      reads.set(n, r);
    }
    return r;
  };

  const memo = new Map<Node<object>, Node<object>>();
  const d = (n: Node<object>): Node<object> => {
    let r = memo.get(n);
    if (!r && n.op === 'ref') {
      for (const body of longChain(n, s => (s === symbol ? undefined : ctx.bodyOf?.(s)))) d(body);
    }
    if (!r) {
      r = n.origin.missing ? n : varies(n) ? rateOf(n) : zero;
      memo.set(n, r);
    }
    return r;
  };
  const rateOf = (n: Node<object>): Node<object> => {
    switch (n.op) {
      case 'ref': {
        const body = bodyOf(n);
        return body ? d(body) : num(1);
      }
      case 'sum':
        return sum(n.terms.map(d));
      case 'product':
        return sum(
          n.terms.map((t, k) => product(n.terms.map((other, j) => (j === k ? d(t) : other))))
        );
      case 'power': {
        // Right-associative: `a^b^c` is `a^(b^c)`.
        const [base, ...rest] = n.terms;
        const exponent = rest.length === 1 ? rest[0] : make({ op: 'power', terms: rest });
        return applyRule('pow', [base, exponent], [d(base), d(exponent)]);
      }
      case 'call': {
        // A function of a list (ticket 2736) has no rule, as none has more
        // than three arguments: its members are read as arguments, so that
        // what is refused, and for what, is what was before the list was a node.
        const args = callArguments(n.args);
        return applyRule(ctx.nameOf(n.fn), args, args.map(d));
      }
      case 'pick': {
        // The chosen member's; the choice is constant between its jumps.
        const list = pickList(n);
        if (list) {
          // The members' derivatives are one list for every index (ticket 2736).
          const dl = d(list);
          return isZero(dl) ? zero : make({ op: 'pick', terms: [n.terms[0], dl] });
        }
        const [index, ...members] = n.terms;
        const ds = members.map(d);
        return ds.every(isZero) ? zero : make({ op: 'pick', terms: [index, ...ds] });
      }
      case 'list': {
        // Read by a `pick` alone (a call's is read member by member above):
        // the list of the derivatives, or 0 for a list of zeros.
        const ds = n.members.map(d);
        return ds.every(isZero) ? zero : make({ op: 'list', members: ds });
      }
      case 'reduce': {
        if (n.reducer !== 'sum' || n.bounds.some(varies)) {
          throw new NoDerivative('loop', n.reducer === 'prod' ? 'a product' : `a ${n.reducer}`);
        }
        const { reducer, symbol: k, domain, bounds } = n;
        return make({ op: 'reduce', reducer, symbol: k, domain, bounds, body: d(n.body) });
      }
      case 'flow':
        throw new NoDerivative('loop', '`flow`');
      case 'iterate':
        throw new NoDerivative('loop', n.counter ? '`fold`' : '`iterate`');
      case 'compare':
      case 'and':
      case 'or':
      case 'not':
        throw new NoDerivative('boolean', '');
      case 'literal':
        return zero;
    }
  };
  if (['compare', 'and', 'or', 'not'].includes(root.op)) throw new NoDerivative('boolean', '');
  return d(root);
}
