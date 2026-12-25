/**
 * `diff` and `grad` (ticket 2196): functions that take a function and
 * return one, whose body is the derivative of the body taken.
 */

import { serialize } from '../../parser/serialize.js';
import { make, originOf, replaceNodes } from './nodes.js';
import { limitError, typeError } from './errors.js';
import { isCallExpressionNode } from '../../parser/ast.js';
import { describeValue, inShapeOf, scalarValue } from './values.js';
import { bare, describeArgument } from './context.js';
import type { TupleValue, Value } from './values.js';
import type { SymbolId, SymbolTable } from '../symbols.js';
import type { OperationRegistry } from '@versiera/mathlib';
import type { Node } from '../ir.js';
import type { DerivativeName } from '../derivative.js';
import {
  DERIVATIVE_MESSAGES,
  NoDerivative,
  differentiate,
  isDerivativeName,
} from '../derivative.js';
import type { Body, Library } from './nodes.js';
import type { Argument, Context, FunctionValue } from './context.js';
import type { AST, CallExpressionNode } from '../../parser/ast.js';

/** What derivatives are read with. */
export interface DerivativeParts {
  value: (ast: AST, ctx: Context) => Value;
  /** A value where one is expected: a collection is read once per member. */
  single: (v: Value, ast: AST, ctx: Context) => Value;
  library: Library;
  symbols: Pick<SymbolTable, 'get'>;
  /** The function an argument names or returns; undefined where it is none. */
  functionValue: (ast: AST, ctx: Context) => FunctionValue | undefined;
  /** The derivative a library declares for a function of its own. */
  ruleOf: (fn: SymbolId) => ReturnType<OperationRegistry['getDerivative']>;
  /** A new variable, named as the parameter it stands for. */
  variable: (name: string, at: AST, ctx: Context) => SymbolId;
  readsAxes: (n: Node<object>) => boolean;
  /** A value no plan reads, typed all the same so that its errors show. */
  recordChecked: (v: Value, ctx: Context) => void;
  /** `node` must be real, or `message` is the cell's error. */
  mustBeReal: (node: Node<object>, message: string) => void;
}

/** An argument that must be real, since a rule along a real variable was used. */
interface AlongReal {
  node: Node<object>;
  message: string;
}

export function createDerivatives(parts: DerivativeParts) {
  const { value, single, library, symbols, functionValue, ruleOf, variable } = parts;
  const { readsAxes, recordChecked, mustBeReal } = parts;

  /** Those of the derivatives inside the one being taken. */
  let alongReal: AlongReal[] | undefined;

  /** The function `diff(f)` or `grad(f)` returns, when `ast` is such a call. */
  const derivativeFunction = (ast: AST, ctx: Context): FunctionValue | undefined => {
    const call = bare(ast);
    if (!isCallExpressionNode(call)) return undefined;
    const symbol = ctx.cell.bindings.get(call.callee);
    const s = symbol !== undefined ? symbols.get(symbol) : undefined;
    if (s?.kind !== 'language-function' || !isDerivativeName(s.name)) return undefined;
    const name: DerivativeName = s.name;
    if (call.args.length !== 1) {
      throw typeError(
        DERIVATIVE_MESSAGES.arity(name, call.args.length),
        call,
        'wrong-argument-count'
      );
    }
    const [arg] = call.args;
    const text = serialize(call);
    const f = functionValue(arg, ctx);
    if (!f) {
      const v = value(arg, ctx);
      const nodes = v.kind === 'scalar' ? [v.node] : v.kind === 'tuple' ? v.numbers : [];
      if (nodes.some(n => readsAxes(n))) throw limitError('derivative-field', call.range);
      throw typeError(
        DERIVATIVE_MESSAGES.notFunction(name, serialize(bare(arg))),
        arg,
        'derivative-of'
      );
    }
    // A parameter of a function being checked: its derivative is unknown too.
    if (f.unknown) return { ...f, key: `${name}(?)`, text };
    const n = f.params.length;
    if (name === 'diff' && n !== 1) {
      throw typeError(DERIVATIVE_MESSAGES.variables(f.text, n), arg, 'derivative-of');
    }
    if (name === 'grad' && n === 1)
      throw typeError(DERIVATIVE_MESSAGES.single(f.text), arg, 'derivative-of');
    return {
      kind: 'function',
      key: `${name}(${f.key})`,
      text,
      params: f.params,
      apply: (args, at, site) => derivativeAt(name, f, text, args, at, site),
    };
  };

  /** `diff(f)` or `grad(f)`, written `text`, at `args`. */
  const derivativeAt = (
    name: DerivativeName,
    f: FunctionValue,
    text: string,
    args: readonly Argument[],
    at: AST,
    ctx: Context
  ): Value => {
    const origin = originOf(ctx, at);
    const numbers = args.map(given => {
      const a = given.kind === 'function' ? given : single(given, at, ctx);
      if (a.kind === 'scalar') return a.node;
      throw limitError('derivative-value', at.range, `\`${text}\` at ${describeArgument(a)}`);
    });
    const variables = f.params.map(param => variable(param, at, ctx));
    const outer = alongReal;
    const inside: AlongReal[] = [];
    alongReal = inside;
    const by = new Set<string>();
    let body: Value;
    const rates: Node<object>[][] = [];
    try {
      const refs = variables.map(symbol =>
        scalarValue(make({ op: 'ref', symbol }, origin, ctx.alloc))
      );
      body = f.apply(refs, at, ctx);
      const scalar = body.kind === 'scalar';
      if (!scalar && (body.kind !== 'tuple' || name === 'grad')) {
        throw limitError('derivative-value', at.range, `${f.text} returns ${describeValue(body)}`);
      }
      const of = body.kind === 'scalar' ? [body.node] : (body as TupleValue).numbers;
      for (const along of variables) {
        rates.push(
          of.map(n =>
            differentiate(n, along, {
              make: b => make(b as Body, origin, ctx.alloc),
              fn: fn => {
                const id = library(fn);
                if (!id) throw new NoDerivative('rule', fn);
                return id;
              },
              nameOf: id => symbols.get(id).name,
              ruleOf,
              alongReal: fn => by.add(fn),
            })
          )
        );
      }
    } catch (e) {
      if (!(e instanceof NoDerivative)) throw e;
      if (e.why === 'boolean')
        throw typeError(DERIVATIVE_MESSAGES.boolean(f.text), at, 'derivative-of');
      throw limitError(
        e.why === 'rule' ? 'derivative-rule' : 'derivative-loop',
        at.range,
        e.why === 'rule' ? `\`${e.what}\`` : `${f.text} has ${e.what}`
      );
    } finally {
      alongReal = outer;
    }
    // The arguments, in the variables' place.
    const memo = new Map<Node<object>, Node<object>>();
    const placed = (n: Node<object>) =>
      replaceNodes(
        n,
        m => {
          const k = m.op === 'ref' ? variables.indexOf(m.symbol) : -1;
          return k < 0 ? undefined : numbers[k];
        },
        ctx,
        memo
      );
    if (!ctx.dry) {
      // `f` itself is typed at the arguments, so its errors show.
      recordChecked(
        body.kind === 'scalar'
          ? scalarValue(placed(body.node))
          : inShapeOf(body as TupleValue, (body as TupleValue).numbers.map(placed)),
        ctx
      );
      const needed = inside.map(r => ({ ...r, node: placed(r.node) }));
      if (by.size > 0) {
        const reads = [...by].map(fn => `\`${fn}\``).join(' and ');
        for (const node of numbers) {
          const message = DERIVATIVE_MESSAGES.complex(f.text, reads, argumentText(node, at));
          needed.push({ node, message });
        }
      }
      if (outer) outer.push(...needed);
      else {
        for (const { node, message } of needed) {
          mustBeReal(node, message);
          recordChecked(scalarValue(node), ctx);
        }
      }
    }
    const out = rates.map(r => r.map(placed));
    if (name === 'grad') return { kind: 'tuple', numbers: out.map(r => r[0]) };
    return body.kind === 'tuple' ? inShapeOf(body, out[0]) : scalarValue(out[0][0]);
  };

  /** An argument as written, where the call wrote it. */
  const argumentText = (node: Node<object>, at: AST): string =>
    node.op === 'ref' ? symbols.get(node.symbol).name : serialize(bare(at));

  /** `diff$apply(diff(f), x)`, the body of a named derivative; or a bare `diff(f)`, an error. */
  const derivativeValue = (ast: CallExpressionNode, ctx: Context): Value => {
    const bareCall = derivativeFunction(ast, ctx);
    if (bareCall)
      throw typeError(DERIVATIVE_MESSAGES.bare(bareCall.text), ast, 'function-without-arguments');
    const [of, ...rest] = ast.args;
    const f = derivativeFunction(of, ctx)!;
    if (!f.unknown && rest.length !== f.params.length) {
      throw typeError(
        DERIVATIVE_MESSAGES.applied(f.text, f.params.length, rest.length),
        ast,
        'wrong-argument-count'
      );
    }
    const args = rest.map(a => single(value(a, ctx), a, ctx));
    return f.apply(args, of, ctx);
  };

  return { derivativeFunction, derivativeValue };
}
