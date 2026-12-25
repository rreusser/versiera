/** The nodes elaboration builds: each has the origin of what is written, and a number from the pass's counter. */

import { children, payloadOf, rebuild, structuralHash } from '../ir.js';
import type { SymbolId } from '../symbols.js';
import type { Node, NodeId, Origin } from '../ir.js';
import { ElaborationError } from './errors.js';
import type { Context } from './context.js';
import type { AST } from '../../parser/ast.js';

/** The symbol of a library's function, when a library has it. */
export type Library = (name: string) => SymbolId | undefined;

export type Body = { op: Node<object>['op'] } & Record<string, unknown>;

export const make = (body: Body, origin: Origin, ctxAlloc: () => NodeId): Node<object> => {
  const shaped = body as unknown as Node<object>;
  const hash = structuralHash(
    shaped.op,
    payloadOf(shaped),
    children(shaped).map(c => c.hash)
  );
  return { ...body, id: ctxAlloc(), origin, hash, ann: {} } as unknown as Node<object>;
};

export const originOf = (ctx: Context, ast: AST | undefined): Origin => ({
  cellId: ctx.cell.id,
  ...(ast?.range ? { range: ast.range } : {}),
  ...(ctx.inlinedFrom ? { inlinedFrom: ctx.inlinedFrom } : {}),
});

export const literal = (v: number, ast: AST | undefined, ctx: Context): Node<object> =>
  make({ op: 'literal', value: v }, originOf(ctx, ast), ctx.alloc);

/** A node's value when it is arithmetic on real literals; else undefined. */
export const constant = (n: Node<object>): number | undefined => {
  if (n.op === 'literal') return typeof n.value === 'number' ? n.value : undefined;
  if (n.op === 'sum' || n.op === 'product') {
    const vs = n.terms.map(constant);
    if (vs.some(v => v === undefined)) return undefined;
    return (vs as number[]).reduce(
      (a, b) => (n.op === 'sum' ? a + b : a * b),
      n.op === 'sum' ? 0 : 1
    );
  }
  if (n.op === 'power' && n.terms.length === 2) {
    const [a, b] = n.terms.map(constant);
    return a === undefined || b === undefined ? undefined : a ** b;
  }
  return undefined;
};

/** `pick(i, m0, m1, …)`: member `i` of `nodes`, chosen when it runs; `NaN` off `0..n-1`. */
export const pickNode = (
  i: Node<object>,
  nodes: readonly Node<object>[],
  ast: AST,
  ctx: Context
): Node<object> => make({ op: 'pick', terms: [i, ...nodes] }, originOf(ctx, ast), ctx.alloc);

/** Arithmetic on index nodes, with the built-in functions it calls. */
export const arithmetic = (library: Library) => (ast: AST, ctx: Context) => {
  const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
  const num = (v: number) => literal(v, ast, ctx);
  const plus = (...terms: Node<object>[]) => node({ op: 'sum', terms });
  const neg = (a: Node<object>) => node({ op: 'product', terms: [num(-1), a] });
  const times = (...terms: Node<object>[]) => node({ op: 'product', terms });
  const over = (a: Node<object>, b: Node<object>) =>
    times(a, node({ op: 'power', terms: [b, num(-1)] }));
  const call = (name: string, ...args: Node<object>[]) => {
    const fn = library(name);
    if (!fn)
      throw new ElaborationError(
        `${name} is needed to read a member by its index`,
        ast.range,
        'resolve',
        'internal-error'
      );
    return node({ op: 'call', fn, args });
  };
  const pow = (a: Node<object>, b: Node<object>) => node({ op: 'power', terms: [a, b] });
  return { num, plus, neg, times, over, call, pow };
};

/** `n` with `by` for each reference to `symbol`. */
export const substitute = (
  n: Node<object>,
  symbol: SymbolId,
  by: Node<object>,
  ctx: Context
): Node<object> => {
  if (n.op === 'ref') return n.symbol === symbol ? by : n;
  const kids = children(n);
  const next = kids.map(k => substitute(k, symbol, by, ctx));
  if (next.every((k, i) => k === kids[i])) return n;
  return make(rebuild(n, next, {}) as unknown as Body, n.origin, ctx.alloc);
};

/** `n` with each node that `f` replaces replaced; new nodes get new ids. */
export const replaceNodes = (
  n: Node<object>,
  f: (n: Node<object>) => Node<object> | undefined,
  ctx: Context,
  memo = new Map<Node<object>, Node<object>>()
): Node<object> => {
  const done = memo.get(n);
  if (done) return done;
  let out: Node<object>;
  const replaced = f(n);
  if (replaced) {
    out = replaced;
  } else if (n.op === 'ref') {
    out = n;
  } else {
    const kids = children(n);
    const next = kids.map(k => replaceNodes(k, f, ctx, memo));
    if (next.every((k, i) => k === kids[i])) {
      out = n;
    } else {
      const shaped = rebuild(n, next, {});
      out = {
        ...shaped,
        id: ctx.alloc(),
        hash: structuralHash(
          shaped.op,
          payloadOf(shaped),
          next.map(k => k.hash)
        ),
      };
    }
  }
  memo.set(n, out);
  return out;
};
