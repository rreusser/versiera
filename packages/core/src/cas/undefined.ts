/**
 * Where a term of a simplification has no value on an interval (ticket
 * 2591): `sqrt(x)` in ℝ for x < 0, `bessely0(x)` for x < 0 in either
 * system. A rule that drops or cancels a term assumes the generic point
 * (ticket 0365), so it may fill an isolated point but not an interval.
 */

import type { AST } from '../parser/main.js';
import {
  type Constraint,
  type OperationRegistry,
  realDomainStatus,
  createConstraint,
  pointRange,
  unboundedConstraint,
} from '@versiera/mathlib';
import { astChildren } from './conditional.js';
import { inferNodeConstraint } from './constraint-inference.js';
import type { CASContext } from './context.js';
import { numbersOf } from './rewrites.js';

/** An argument as the test reads it: its range, and whether its type is complex. */
export interface GapArgument {
  readonly constraint?: Constraint;
  readonly complex: boolean;
}

/**
 * Whether `name(args)` may be undefined on an interval of its arguments
 * though they are all defined. `real`: the call is computed in ℝ. Over ℂ
 * a function leaves its real domain for its complex signature, so only
 * one that has none, or whose value off the domain is not the complex one
 * (`beta`), has a gap. One undefined at isolated points (`gamma`) has none.
 */
export function leavesGap(
  registry: OperationRegistry,
  name: string,
  args: readonly GapArgument[],
  real: boolean
): boolean {
  const domain = registry.findSignatureMatch(
    name,
    args.map(() => 'real')
  )?.signature.realDomain;
  if (!domain) return false;
  if (!real && (domain.nonRealOutside || args.some(a => a.complex))) {
    const over = registry.findSignatureMatch(
      name,
      args.map(() => 'complex')
    );
    if (over?.signature.argTypes.every(t => t === 'complex')) return false;
  }
  const constraints = args.map(a => {
    const c = a.constraint ?? unboundedConstraint();
    return real ? createConstraint(c.real, pointRange(0)) : c;
  });
  const status = realDomainStatus(domain, constraints);
  return status === 'outside' || (status === 'maybe' && !domain.isolated?.(constraints));
}

/** Per context, then per node: nodes are immutable and the context fixes the names. */
const memos = new WeakMap<CASContext, WeakMap<AST, boolean>>();

/**
 * May be undefined on an interval: a call below `node` leaves a gap, or a
 * name the context lists in `gaps` does. A comparison always has a value
 * (false where a side has none), so a condition never passes a gap on.
 */
export function mayHaveGap(node: AST, context: CASContext): boolean {
  let memo = memos.get(context);
  if (!memo) memos.set(context, (memo = new WeakMap()));
  const known = memo.get(node);
  if (known !== undefined) return known;
  let out = false;
  switch (node.type) {
    case 'Identifier':
      out = context.gaps?.has(node.name) ?? false;
      break;
    case 'Comparison':
    case 'LogicalAnd':
    case 'LogicalOr':
    case 'LogicalNot':
      break;
    default:
      out =
        astChildren(node).some(c => mayHaveGap(c, context)) ||
        (node.type === 'CallExpression' && gap(node.callee.name, node.args, context)) ||
        // Right-associative: `a^b^c` is `a^(b^c)`, whose exponent is not one node.
        (node.type === 'Power' &&
          gap('pow', [node.terms[0], node.terms.length === 2 ? node.terms[1] : null], context));
  }
  memo.set(node, out);
  return out;
}

function gap(name: string, args: readonly (AST | null)[], context: CASContext): boolean {
  return leavesGap(
    context.registry,
    name,
    args.map(a => ({
      // A node this pass has just built has no range attached yet.
      constraint: a ? (a.constraint ?? inferNodeConstraint(a, context)) : undefined,
      complex: a?.numericType === 'complex' || a?.numericType === 'imaginary',
    })),
    numbersOf(context) === 'real'
  );
}
