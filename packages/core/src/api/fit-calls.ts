import { serialize } from '../parser/serialize.js';
import {
  createRealNode,
  isCallExpressionNode,
  isValueNode,
  PowerNode,
  ProductNode,
  SumNode,
  type AST,
} from '../parser/ast.js';
import { mapChildren } from '../parser/map-children.js';
import { FIT_MESSAGES, isFitFunctionName, isMeasureName } from '../analysis/fit.js';
import { limitMessage } from '../analysis/limits.js';

/**
 * `normalize` and `centered` in an expression written as LaTeX (D40 C11,
 * ticket 2040), as `elaborate` lowers them in a plot: `normalize(v, lo,
 * hi)` with both ends written is the arithmetic `(v - lo) / (hi - lo)`.
 * A fitted end (`normalize(v)`, any `centered`) is
 * fitted over a drawing, and a lone expression has none: the limit
 * `fit-outside-display` (D55 §2). `shadowed` names a definition of the
 * name, which keeps it.
 */
export function lowerFitCalls(ast: AST, shadowed: (name: string) => boolean): AST {
  const defined = new Set<string>();
  collectDefinedFunctions(ast, defined);
  const walk = (node: AST): AST => {
    const mapped = mapChildren(node, walk);
    if (!isCallExpressionNode(mapped)) return mapped;
    const name = mapped.callee.name;
    if (isMeasureName(name)) throw new Error(FIT_MESSAGES.measureOutside(name));
    if (!isFitFunctionName(name) || defined.has(name) || shadowed(name)) return mapped;
    const call = serialize(mapped);
    const args = mapped.args;
    const stringOf = (a: AST): string | undefined => {
      const v = isValueNode(a) ? (a.value as { value?: unknown }).value : undefined;
      return typeof v === 'string' ? v : undefined;
    };
    const isString = (a: AST) => stringOf(a) !== undefined;
    if (name === 'centered') {
      if (args.length < 1 || args.length > 2 || (args.length === 2 && isString(args[1]))) {
        throw new Error(FIT_MESSAGES.centeredArgs(call));
      }
    } else {
      if (args.length !== 1 && args.length !== 3) {
        throw new Error(FIT_MESSAGES.normalizeArity(call));
      }
      args.slice(1).forEach((end, k) => {
        if (stringOf(end) === 'auto') {
          throw new Error(FIT_MESSAGES.auto(call, serialize(args[0]), k === 0 ? 'lo' : 'hi'));
        }
        if (isString(end)) throw new Error(FIT_MESSAGES.badEnd(call, serialize(end)));
      });
    }
    if (name === 'centered' || args.length === 1) {
      throw new Error(limitMessage('fit-outside-display', `\`${call}\``));
    }
    const [v, lo, hi] = args;
    const minus = (a: AST, b: AST) => new SumNode([a, new ProductNode([createRealNode(-1), b])]);
    return new ProductNode([minus(v, lo), new PowerNode([minus(hi, lo), createRealNode(-1)])]);
  };
  return walk(ast);
}

/** Names of the functions a tree defines (`f(x) := …`). */
function collectDefinedFunctions(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Record<string, unknown>;
  if (n.type === 'FunctionDefinition') {
    const name = n.name as { name?: unknown } | undefined;
    if (name && typeof name.name === 'string') out.add(name.name);
  }
  for (const v of Object.values(n)) collectDefinedFunctions(v, out);
}
