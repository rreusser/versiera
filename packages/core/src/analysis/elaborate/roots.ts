/**
 * The sets that solve for something: `roots(p)` of a polynomial (ticket
 * 2563), and `zeros(f, Z)` and `poles(f, Z)` by rational approximation
 * (ticket 2568). Each takes an expression in its one free variable.
 */

import { serialize } from '../../parser/serialize.js';
import { constant, literal, make, originOf, substitute } from './nodes.js';
import { children } from '../ir.js';
import { bare } from './context.js';
import type { Scalar, SymbolId, SymbolTable } from '../symbols.js';
import type { Node } from '../ir.js';
import { LIST_MAX, componentsOf, describeValue, isPair } from './values.js';
import { ElaborationError, limitError, typeError } from './errors.js';
import type { Context } from './context.js';
import type { Collection, Value } from './values.js';
import type { Body, Library } from './nodes.js';
import type { AST, CallExpressionNode } from '../../parser/ast.js';

/** What these sets are read with. */
export interface RootParts {
  value: (ast: AST, ctx: Context) => Value;
  /** `value`, with every collection it reads as one value lifted around it. */
  closed: (ast: AST, ctx: Context) => Value;
  asScalar: (v: Value, ast: AST, ctx: Context) => Node<object>;
  asComplex: (items: readonly Node<object>[], ast: AST, ctx: Context) => Node<object>;
  library: Library;
  symbols: Pick<SymbolTable, 'get'>;
  /** The view's complex variable, where the view has one. */
  complexVariable: SymbolId | undefined;
  /** A node's value when it is the same for the whole plot, and known now. */
  known: (n: Node<object>) => unknown;
  /** How often a node changes (2: from point to point), and the bindings it reads. */
  readsOf: (n: Node<object>) => { rate: 0 | 1 | 2; bound?: ReadonlySet<SymbolId> };
  /** The members of `ast`, a finite list or set for the function `name`; undefined where how many is not known now. */
  membersOf: (ast: AST, name: string, call: AST, ctx: Context) => readonly Value[] | undefined;
  listed: (ordered: boolean, items: readonly Value[], ast: AST, ctx: Context) => Collection;
  inRange: (i: Node<object>, count: Node<object>, v: Value, ast: AST, ctx: Context) => Value;
  freshIndex: (name: string, ctx: Context) => SymbolId;
}

export function createRoots(parts: RootParts) {
  const { value, closed, asScalar, asComplex, library, symbols, known } = parts;
  const { readsOf, membersOf, listed, inRange, freshIndex } = parts;
  /**
   * `arg`, a number written in its one free variable (an axis, or the
   * view's complex variable), elaborated with that variable left standing
   * (tickets 2563, 2568): the view's complex variable is a reference to
   * itself, not `x + y i`. Reading two is a type error; `variable` is
   * undefined where it reads none.
   */
  const inOneVariable = (
    arg: AST,
    ctx: Context,
    written: string,
    what: string,
    takes: string
  ): { p: Node<object>; variable: SymbolId | undefined } => {
    const origin = originOf(ctx, arg);
    const z = parts.complexVariable;
    const marker = (symbol: SymbolId) => make({ op: 'ref', symbol }, origin, ctx.alloc);
    const at = z ? { ...ctx, subst: new Map([...ctx.subst, [z, marker(z)]]) } : ctx;
    const v = value(arg, at);
    if (v.kind === 'collection') {
      throw typeError(
        `\`${written}\`: ${takes}, and \`${serialize(bare(arg))}\` is ${describeValue(v)}`,
        arg,
        'wrong-argument'
      );
    }
    const p = asScalar(v, arg, at);
    const isVariable = (symbol: SymbolId) => symbol === z || symbols.get(symbol).kind === 'axis';
    const read = new Set<SymbolId>();
    const seen = new Set<Node<object>>();
    const visit = (n: Node<object>) => {
      if (seen.has(n)) return;
      seen.add(n);
      if (n.op === 'ref' && isVariable(n.symbol)) read.add(n.symbol);
      children(n).forEach(visit);
    };
    visit(p);
    if (read.size > 1) {
      const names = [...read].map(s => `\`${symbols.get(s).name}\``).join(' and ');
      throw typeError(
        `\`${written}\`: ${what} has one free variable, and \`${serialize(bare(arg))}\` reads ${names}; write a number for one of them`,
        arg,
        'wrong-argument'
      );
    }
    return { p, variable: [...read][0] };
  };

  /** Whether `a` varies along a continuous parameter, or from point to point. */
  const alongAxis = (a: Node<object>): boolean => {
    const r = readsOf(a);
    return !r.bound && r.rate === 2;
  };

  const alongContinuous = (a: Node<object>): boolean => {
    const r = readsOf(a);
    if (!r.bound) return r.rate === 2;
    return [...r.bound].some(b => {
      const s = symbols.get(b);
      return s.kind !== 'bound' || s.continuous;
    });
  };

  /** The highest degree `roots` solves (ticket 2563). */
  const ROOTS_MAX_DEGREE = 256;

  /**
   * `roots(p)` (ticket 2563): the set of the complex roots of the
   * polynomial `p`, written in its one free variable (an axis, or the
   * view's complex variable), each as often as its multiplicity (a set
   * keeps repeats, D53 §1). `p` is elaborated with that variable left
   * standing, expanded into its coefficients, which read no variable, and
   * member `k` is the call `roots(k, c0, c1, …, cn)` of the registered
   * signature. The coefficients must be the same for every sample:
   * constants (folded) or sliders' values (computed once per change).
   */
  const rootsSet = (fn: SymbolId, ast: CallExpressionNode, ctx: Context): Value => {
    const written = serialize(bare(ast));
    if (ast.args.length !== 1) {
      throw typeError(
        `\`${written}\`: \`roots\` takes the polynomial and nothing else, such as \`roots(${
          ast.args[0] ? serialize(bare(ast.args[0])) : 'x^2 + 2*x + 1'
        })\``,
        ast,
        'wrong-argument-count'
      );
    }
    const arg = ast.args[0];
    const origin = originOf(ctx, ast);
    const { p, variable } = inOneVariable(
      arg,
      ctx,
      written,
      'a polynomial',
      `roots takes one polynomial, such as \`roots(x^2 + 2*x + 1)\``
    );

    // Its coefficients, lowest degree first; `undefined` is zero.
    type Poly = (Node<object> | undefined)[];
    const node = (body: Body) => make(body, origin, ctx.alloc);
    const num = (n: Node<object>): Scalar | undefined =>
      n.op === 'literal' && typeof n.value !== 'boolean' ? n.value : undefined;
    const parts = (s: Scalar) => (typeof s === 'object' ? s : { re: Number(s), im: 0 });
    const lit = (re: number, im: number) =>
      node({ op: 'literal', value: im === 0 ? re : { re, im } });
    const add = (a: Node<object> | undefined, b: Node<object> | undefined) => {
      if (!a) return b;
      if (!b) return a;
      const x = num(a);
      const y = num(b);
      if (x !== undefined && y !== undefined) {
        const [u, w] = [parts(x), parts(y)];
        return lit(u.re + w.re, u.im + w.im);
      }
      return node({ op: 'sum', terms: [a, b] });
    };
    const mul = (a: Node<object> | undefined, b: Node<object> | undefined) => {
      if (!a || !b) return undefined;
      const x = num(a);
      const y = num(b);
      if (x !== undefined && y !== undefined) {
        const [u, w] = [parts(x), parts(y)];
        return lit(u.re * w.re - u.im * w.im, u.re * w.im + u.im * w.re);
      }
      if (x !== undefined && x === 1) return b;
      if (y !== undefined && y === 1) return a;
      return node({ op: 'product', terms: [a, b] });
    };
    const times = (a: Poly, b: Poly): Poly => {
      const out: Poly = new Array(a.length + b.length - 1).fill(undefined);
      a.forEach((x, i) => b.forEach((y, j) => (out[i + j] = add(out[i + j], mul(x, y)))));
      return out;
    };
    const reads = new Map<Node<object>, boolean>();
    const readsVariable = (n: Node<object>): boolean => {
      let r = reads.get(n);
      if (r === undefined) {
        r = (n.op === 'ref' && n.symbol === variable) || children(n).some(readsVariable);
        reads.set(n, r);
      }
      return r;
    };
    const notPolynomial = (n: Node<object>, why: string) =>
      typeError(
        `\`${written}\`: roots takes a polynomial in \`${symbols.get(variable!).name}\`, and \`${serialize(bare(arg))}\` is not one: ${why}`,
        arg,
        'wrong-argument'
      );
    const polynomial = (n: Node<object>): Poly => {
      if (variable === undefined || !readsVariable(n)) return [n];
      if (n.op === 'ref') return [undefined, literal(1, ast, ctx)];
      if (n.op === 'sum') {
        const out: Poly = [];
        for (const t of n.terms) {
          polynomial(t).forEach((c, k) => (out[k] = add(out[k], c)));
        }
        return out;
      }
      if (n.op === 'product') return n.terms.map(polynomial).reduce(times);
      if (n.op === 'power') {
        const [base, ...rest] = n.terms;
        const exponent = rest.length === 1 ? rest[0] : node({ op: 'power', terms: rest });
        if (readsVariable(exponent)) throw notPolynomial(n, 'its variable is in an exponent');
        const raw = constant(exponent) ?? known(exponent);
        const k = typeof raw === 'number' ? raw : NaN;
        if (!Number.isInteger(k) || k < 0) {
          throw notPolynomial(
            n,
            `a power of its variable must be a whole number, at least 0, the same for the whole plot`
          );
        }
        if (k > ROOTS_MAX_DEGREE) {
          throw limitError('roots-degree', ast.range, `\`${written}\` has degree at least ${k}`);
        }
        const b = polynomial(base);
        let out: Poly = [literal(1, ast, ctx)];
        for (let i = 0; i < k; i++) out = times(out, b);
        return out;
      }
      if (n.op === 'reduce' && (n.reducer === 'sum' || n.reducer === 'prod')) {
        // A sum or product over a range of constants, written out.
        const [a, b, h] = n.bounds.map(x => constant(x) ?? known(x));
        if (typeof a !== 'number' || typeof b !== 'number' || typeof h !== 'number' || h === 0) {
          throw notPolynomial(
            n,
            `the range of its \`${n.reducer}\` is not the same for the whole plot`
          );
        }
        const count = Math.max(0, Math.floor((b - a) / h + 1e-9) + 1);
        if (count > ROOTS_MAX_DEGREE * 4) {
          throw limitError(
            'roots-degree',
            ast.range,
            `\`${written}\` has a ${n.reducer} of ${count} terms`
          );
        }
        let out: Poly = n.reducer === 'sum' ? [] : [literal(1, ast, ctx)];
        for (let i = 0; i < count; i++) {
          const term = polynomial(substitute(n.body, n.symbol, literal(a + i * h, ast, ctx), ctx));
          if (n.reducer === 'prod') out = times(out, term);
          else term.forEach((c, k) => (out[k] = add(out[k], c)));
        }
        return out;
      }
      throw notPolynomial(n, 'it applies a function to its variable');
    };
    const coefficients = polynomial(p);
    while (coefficients.length > 1 && coefficients[coefficients.length - 1] === undefined) {
      coefficients.pop();
    }
    const degree = coefficients.length - 1;
    if (degree > ROOTS_MAX_DEGREE) {
      throw limitError('roots-degree', ast.range, `\`${written}\` has degree ${degree}`);
    }
    const args = coefficients.map(c => c ?? literal(0, ast, ctx));
    // Coefficients that read a binding are solved once per member, or per
    // sample along an interval, on the CPU: the sweep follows each root
    // (`SweepFollow`, ticket 2564). Per pixel there is no solver.
    if (!ctx.dry && args.some(alongAxis)) {
      throw limitError(
        'roots-continuous',
        ast.range,
        'its coefficients vary from point to point',
        'type',
        'step a parameter, as in `{ p : t in 0..1..0.01, p in roots(z^2 + t) }`'
      );
    }
    const items = Array.from(
      { length: degree },
      (_, k): Value => ({
        kind: 'scalar',
        node: node({ op: 'call', fn, args: [literal(k, ast, ctx), ...args] }),
      })
    );
    return listed(false, items, ast, ctx);
  };

  /** The most support points the extended library's AAA takes: a set has at most one fewer members. */
  const AAA_MMAX = 100;

  /**
   * `zeros(f, Z)` and `poles(f, Z)` (ticket 2568): the sets of the zeros
   * and poles of `f`, written in its one free variable, found by AAA
   * rational approximation of `f` sampled at the points of `Z`. Member `k`
   * is the call `zeros(k, z1, …, zM, f(z1), …, f(zM))` of the extended library's
   * signature, NaN past the last, and `k = -1` counts them: how many there
   * are is known only when it runs, at most one fewer than AAA's support
   * points. The samples must be the same for every point drawn: constants
   * or sliders' values, computed on the CPU once per change.
   */
  const aaaSet = (
    fn: SymbolId,
    name: 'zeros' | 'poles',
    ast: CallExpressionNode,
    ctx: Context
  ): Value => {
    const written = serialize(bare(ast));
    const example = `\`${name}(sin(z), [3*exp(2*pi*i*k/100) : k in 0..99])\``;
    const pairsExample = `\`${name}([(w, sin(w)) : w in [3*exp(2*pi*i*k/100) : k in 0..99]])\``;
    if (ast.args.length !== 1 && ast.args.length !== 2) {
      throw typeError(
        `\`${written}\`: ${name} takes a function's value, written in its one free variable, and the points to sample it at, such as ${example}, or a list of samples (z, f(z)), such as ${pairsExample}`,
        ast,
        'wrong-argument-count'
      );
    }
    /** The members of the list or set `at`, which must have a count fixed for the whole plot. */
    const pointsOf = (at: AST): readonly Value[] => {
      const members = membersOf(at, name, ast, ctx);
      if (!members) {
        throw limitError(
          'list-function-per-sample',
          ast.range,
          `the number of points in \`${serialize(bare(at))}\` follows a slider, or is more than ${LIST_MAX}`
        );
      }
      return members;
    };
    /** A complex number from a member: a number, or a 2-tuple `(x, y)` read as `x + y i`. */
    const complexOf = (m: Value, at: AST, what: string): Node<object> => {
      if (m.kind === 'scalar') return m.node;
      if (isPair(m)) return asComplex(m.numbers, at, ctx);
      throw typeError(
        `\`${written}\`: ${name} ${what}, and a member of \`${serialize(bare(at))}\` is ${describeValue(m)}`,
        at,
        'wrong-argument'
      );
    };
    let points: Node<object>[];
    let values: Node<object>[];
    const at = ast.args[ast.args.length - 1];
    if (ast.args.length === 1) {
      // Samples given as pairs (z, f(z)) (ticket 2570): any data, not only a formula.
      const notSamples = (what: string) =>
        typeError(
          `\`${written}\`: ${name} of one argument takes a list of samples (z, f(z)), such as ${pairsExample}, and ${what}`,
          at,
          'wrong-argument'
        );
      const whole = closed(at, ctx);
      if (whole.kind !== 'collection') {
        throw notSamples(`\`${serialize(bare(at))}\` is ${describeValue(whole)}`);
      }
      const samples = pointsOf(at);
      points = [];
      values = [];
      for (const m of samples) {
        const parts = m.kind === 'tuple' && !m.shape ? componentsOf(m) : undefined;
        if (!parts || parts.length !== 2) {
          throw notSamples(`a member of \`${serialize(bare(at))}\` is ${describeValue(m)}`);
        }
        points.push(complexOf(parts[0], at, 'samples at complex numbers'));
        values.push(complexOf(parts[1], at, 'takes complex values'));
      }
    } else {
      const { p, variable } = inOneVariable(
        ast.args[0],
        ctx,
        written,
        'the function',
        `${name} takes a function's value, such as ${example}`
      );
      points = pointsOf(at).map(m => complexOf(m, at, 'samples at complex numbers'));
      values = points.map(z => (variable === undefined ? p : substitute(p, variable, z, ctx)));
    }
    const args = [...points, ...values];
    if (!ctx.dry && points.some(z => readsOf(z).rate === 2 && !readsOf(z).bound)) {
      throw limitError(
        'list-function-per-sample',
        ast.range,
        `the points of \`${serialize(bare(at))}\` vary from point to point`
      );
    }
    if (!ctx.dry && args.some(alongContinuous)) {
      throw limitError(
        'roots-continuous',
        ast.range,
        'its samples vary along a continuous parameter'
      );
    }
    const most = Math.max(0, Math.min(points.length, AAA_MMAX) - 1);
    if (most === 0) return listed(false, [], ast, ctx);
    const origin = originOf(ctx, ast);
    const node = (body: Body) => make(body, origin, ctx.alloc);
    const member = (k: Node<object>): Node<object> => node({ op: 'call', fn, args: [k, ...args] });
    const re = library('re');
    if (!re)
      throw new ElaborationError(
        're is needed to count zeros and poles',
        ast.range,
        'resolve',
        'internal-error'
      );
    const count = node({ op: 'call', fn: re, args: [member(literal(-1, ast, ctx))] });
    const symbol = freshIndex('k', ctx);
    const k = node({ op: 'ref', symbol });
    return {
      kind: 'collection',
      ordered: false,
      count,
      most,
      at: i => inRange(i, count, { kind: 'scalar', node: member(i) }, ast, ctx),
      sweep: {
        symbol,
        element: { kind: 'scalar', node: member(k) },
        range: {
          start: literal(0, ast, ctx),
          end: literal(most - 1, ast, ctx),
          step: literal(1, ast, ctx),
        },
        omit: node({ op: 'compare', cmp: '>=', left: k, right: count }),
      },
      member: 'number',
    };
  };

  return { rootsSet, aaaSet };
}
