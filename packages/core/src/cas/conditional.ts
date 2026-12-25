/**
 * The conditional `if(c₁, a₁, …, b)` in the CAS (D45 B6, ticket 1063).
 *
 * There is no AST node: the conditional is a call to `if` (D45 B1), with
 * condition–value pairs and an optional last value. Its arguments are
 * folded on their own like any call's; `foldConditional` then applies
 * B6's rewrites, each declared in `rewrites.ts` for both number systems.
 * Arithmetic is never distributed into the values.
 *
 * `mayHaveNoValue` is D45 B2's "may have no value" read on an AST: a rule
 * that drops or cancels a term (`u − u`, `u / u`, `u^0`, `0 · u`) does
 * not fire on such a `u`, because it would draw 0 or 1 where the author
 * asked for a gap.
 */

import type { AST, CallExpressionNode } from '../parser/main.js';
import {
  CallExpressionNode as CallExpression,
  LogicalOrNode as LogicalOr,
  isCallExpressionNode,
  isValueNode,
} from '../parser/main.js';
import { isBooleanValue } from '../values/main.js';
import { CONDITIONAL_NAME } from '../registry/drawing-names.js';
import type { CASContext } from './context.js';
import { allows } from './rewrites.js';

/**
 * A call of the conditional: `if` with at least a condition and a value.
 * A library cannot define `if` (`composeRegistry` refuses it), so the name
 * with two or more arguments is always the conditional.
 */
export function isConditionalCall(node: AST): node is CallExpressionNode {
  return (
    isCallExpressionNode(node) && node.callee.name === CONDITIONAL_NAME && node.args.length >= 2
  );
}

/** The arguments that are values (not conditions): every odd position, and the last value. */
export function conditionalValues(node: CallExpressionNode): AST[] {
  return node.args.filter((_, i) => i % 2 === 1 || i === node.args.length - 1);
}

/** Per context, then per node: nodes are immutable and the context fixes the names. */
const noValueMemo = new WeakMap<CASContext, WeakMap<AST, boolean>>();

/**
 * May have no value (D45 B2): a conditional with no last value is below
 * `node` (an even argument count), or a name the context lists in
 * `noValue` (the pipeline's definitions and opaque nodes with a missing
 * branch below them, `realness.ts` `partiallyDefined`). "No value" is
 * absorbing, except that a boolean always has a value (a comparison with
 * no value is false, D36 M5), so a condition never passes it on.
 */
export function mayHaveNoValue(node: AST, context: CASContext): boolean {
  let memo = noValueMemo.get(context);
  if (!memo) noValueMemo.set(context, (memo = new WeakMap()));
  const known = memo.get(node);
  if (known !== undefined) return known;
  let out: boolean;
  switch (node.type) {
    case 'Identifier':
      out = context.noValue?.has(node.name) ?? false;
      break;
    case 'Comparison':
    case 'LogicalAnd':
    case 'LogicalOr':
    case 'LogicalNot':
      out = false;
      break;
    default:
      if (isConditionalCall(node)) {
        out =
          node.args.length % 2 === 0 ||
          conditionalValues(node).some(v => mayHaveNoValue(v, context));
      } else {
        out = astChildren(node).some(c => mayHaveNoValue(c, context));
      }
  }
  memo.set(node, out);
  return out;
}

/** A node's child expressions: every AST-valued field but a call's callee. */
export function astChildren(node: AST): AST[] {
  const out: AST[] = [];
  const isAst = (v: unknown): v is AST =>
    typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string';
  for (const [key, value] of Object.entries(node)) {
    if (key === 'callee' || key === 'constraint') continue;
    if (Array.isArray(value)) {
      for (const v of value) if (isAst(v)) out.push(v);
    } else if (isAst(value)) {
      out.push(value);
    }
  }
  return out;
}

/** A boolean literal's value, or null. */
function booleanLiteral(node: AST): boolean | null {
  return isValueNode(node) && isBooleanValue(node.value) ? node.value.value : null;
}

/**
 * D45 B6's rewrites on a conditional whose arguments are already folded,
 * or null when none applies. By B1, `if(c₁, a₁, c₂, a₂, b)` is
 * `if(c₁, a₁, if(c₂, a₂, b))`, so each rewrite applies to a pair of the
 * chain as it would to the nested conditional:
 *
 * - `conditional-constant`: a pair whose condition is `false` is dropped;
 *   a pair whose condition is `true` ends the chain with its value as the
 *   last value; `if(b) → b`. A chain whose conditions are all `false` and
 *   that has no last value has no value, which no expression writes: it
 *   is left as it is.
 * - `conditional-merge`: adjacent pairs with equal values join their
 *   conditions with `||` (the first condition that holds wins).
 * - `conditional-equal-values`: a last pair whose value equals the last
 *   value is dropped (`if(c, a, a) → a`); both values are present.
 * - `conditional-not`: `if(!c, a, b) → if(c, b, a)` for the last pair,
 *   with the last value present.
 */
export function foldConditional(node: CallExpressionNode, context: CASContext): AST | null {
  const { args } = node;
  let pairs: [AST, AST][] = [];
  for (let i = 0; i + 1 < args.length; i += 2) pairs.push([args[i], args[i + 1]]);
  let last: AST | undefined = args.length % 2 === 1 ? args[args.length - 1] : undefined;
  let changed = false;

  if (allows(context, 'conditional-constant')) {
    const kept: [AST, AST][] = [];
    for (const [c, v] of pairs) {
      const b = booleanLiteral(c);
      if (b === false) {
        changed = true;
        continue;
      }
      if (b === true) {
        changed = true;
        last = v;
        break;
      }
      kept.push([c, v]);
    }
    // All conditions false and no last value: "no value" has no spelling.
    if (kept.length === 0 && last === undefined) return null;
    pairs = kept;
  }

  if (allows(context, 'conditional-merge')) {
    const merged: [AST, AST][] = [];
    for (const [c, v] of pairs) {
      const prev = merged[merged.length - 1];
      if (prev && prev[1].hash === v.hash) {
        const terms = [prev[0], c].flatMap(t => (t.type === 'LogicalOr' ? t.terms : [t]));
        merged[merged.length - 1] = [new LogicalOr(terms), prev[1]];
        changed = true;
      } else {
        merged.push([c, v]);
      }
    }
    pairs = merged;
  }

  if (allows(context, 'conditional-equal-values') && last !== undefined) {
    while (pairs.length > 0 && pairs[pairs.length - 1][1].hash === last.hash) {
      pairs.pop();
      changed = true;
    }
  }

  if (allows(context, 'conditional-not') && last !== undefined && pairs.length > 0) {
    const [c, v] = pairs[pairs.length - 1];
    if (c.type === 'LogicalNot') {
      pairs[pairs.length - 1] = [c.arg, last];
      last = v;
      changed = true;
    }
  }

  if (!changed) return null;
  if (pairs.length === 0) return last ?? null;
  const flat = pairs.flat();
  return new CallExpression(node.callee, last === undefined ? flat : [...flat, last]);
}
