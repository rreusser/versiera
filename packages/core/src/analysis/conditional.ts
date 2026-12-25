/**
 * The conditional `if(c, a, b)` (ADR D45, ticket 1061).
 *
 * A function of the language, not a registry operation: `elaborate`
 * handles the call (`conditional` there), as it handles `flow`, the
 * drawing constructors and the color functions. Its name shares their
 * namespace: `composeRegistry` refuses a library that defines it, and a
 * cell that defines `if` shadows it with a warning (ticket 0123).
 *
 * `if(c, a, b)` is the IR's `pick(c, b, a)`: member 1 where `c` holds,
 * member 0 where it does not. `if(c1, a1, c2, a2, …, b)` nests from the
 * right, so the first condition that holds wins, and a missing last value
 * is a member with `origin.missing`, a `NaN` literal: "no value" (D45
 * B2). The picks carry the call as written in `origin.conditional`, for
 * the messages below and `describe`. A condition that is constant (it
 * reads only literals, the registry's constants and definitions that
 * fold) is decided while elaborating, so only the branch it takes is
 * planned (D45 B5); the other is still checked (`Program.checked`).
 */

import { CONDITIONAL_NAME } from '../registry/drawing-names.js';
import { isCallExpressionNode, type AST, type CallExpressionNode } from '../parser/ast.js';
import type { ConditionalOrigin } from './ir.js';

export { CONDITIONAL_NAME };

/** How the docs and messages write a call. */
export const CONDITIONAL_USAGE = 'if(c, a, b)';

export function isConditionalName(name: string): boolean {
  return name === CONDITIONAL_NAME;
}

/** `text != 0`, parenthesized when the text is more than one name or number. */
export function notZero(text: string): string {
  return `${/^[\w.]+$/.test(text) ? text : `(${text})`} != 0`;
}

/** The call with `last` written as its last value: `if(k > 2, k, 0)`. */
function withLast(call: string, last: string): string {
  return call.endsWith(')') ? `${call.slice(0, -1)}, ${last})` : `${call}, ${last}`;
}

/** Messages for `if` (D45 B1, B3, B9). */
export const CONDITIONAL_MESSAGES = {
  /** B1: fewer than two arguments. */
  arity: '`if` takes a condition and a value, as in `if(x > 0, x)`',
  /** B3: a number where a condition is. */
  conditionNumber: (text: string) =>
    `the condition of \`if\` is true or false, and \`${text}\` is a number; write \`${notZero(text)}\``,
  /** B3: a boolean branch beside a numeric one, naming the boolean one. */
  mixed: (booleanText: string) =>
    `\`if\` gives a number in one branch and true or false in another, \`${booleanText}\`; ` +
    'to test a second condition give it a value too, `if(c1, a1, c2, a2, …)`',
  /** B3: branches of two different types, named. */
  types: (a: string, b: string) => `\`if\` gives ${a} in one branch and ${b} in another`,
  /** B2: a missing last value of a type that has no "no value". */
  noMissing: (what: string, call: string) =>
    `\`${call}\` gives nothing where its condition is false, and ${what} cannot be missing; write \`${withLast(call, what === 'a string' ? "''" : '[]')}\``,
  /** B9: a missing last value in a `sum` or `prod` body. */
  sumTerm: (c: ConditionalOrigin, reducer: 'sum' | 'prod') =>
    `\`${c.call}\` has no value where ${gap(c)}, and a term with no value would leave the whole ` +
    `${reducer === 'prod' ? 'product' : 'sum'} without one; to skip terms, write ` +
    `\`${withLast(c.call, reducer === 'prod' ? '1' : '0')}\``,
  /** B9: the drawing's `info`. */
  noValue: (c: ConditionalOrigin) => `\`${c.call}\` has no value where ${gap(c)}`,
} as const;

/** Where a call with no last value has none: "`x > 1` is false", "none of `x < 0`, `x > 2` holds". */
export function gap(c: ConditionalOrigin): string {
  return c.conditions.length === 1
    ? `\`${c.conditions[0]}\` is false`
    : `none of ${c.conditions.map(t => `\`${t}\``).join(', ')} holds`;
}

/**
 * For `describe` (D45 B9): "piecewise in 3 pieces", and for a call with
 * no last value "computed where `x > 1`" (or "where one of … holds").
 */
export function describeConditional(c: ConditionalOrigin): string {
  const pieces = c.values.length;
  const missing = c.values.length === c.conditions.length;
  const where =
    c.conditions.length === 1
      ? `computed where \`${c.conditions[0]}\``
      : `computed where one of ${c.conditions.map(t => `\`${t}\``).join(', ')} holds`;
  if (pieces <= 1) return where;
  return missing ? `piecewise in ${pieces} pieces, ${where}` : `piecewise in ${pieces} pieces`;
}

// ---- The parser AST's `if`, which the CAS and LaTeX read ----------------

/** `if(c1, a1, …[, b])` written in a parser AST: a call to the language's `if`. */
export function isConditionalCall(node: unknown): node is CallExpressionNode {
  return (
    isCallExpressionNode(node as AST) && isConditionalName((node as CallExpressionNode).callee.name)
  );
}

/** A call's arguments as conditions, their values, and the last value when it is written (D45 B1). */
export function conditionalArguments<T>(args: readonly T[]): {
  conditions: T[];
  values: T[];
  last: T | undefined;
} {
  const pairs = Math.floor(args.length / 2);
  return {
    conditions: Array.from({ length: pairs }, (_, k) => args[2 * k]),
    values: Array.from({ length: pairs }, (_, k) => args[2 * k + 1]),
    last: args.length % 2 === 1 ? args[args.length - 1] : undefined,
  };
}

/** The longest condition a hint writes out; a longer one is `c`. */
const HINT_TEXT_LIMIT = 60;

/**
 * The hint itself, from the texts of the condition and of the value
 * chosen (undefined for 1); a text too long for a hint is
 * written `c` or `a`. The facade's `compile` words its error the same
 * way (ticket 2095).
 */
export function booleanHint(condition: string, value: string | undefined): string {
  const text = (t: string, generic: string) => (t.length > HINT_TEXT_LIMIT ? generic : t);
  return `if(${text(condition, 'c')}, ${value === undefined ? '1' : text(value, 'a')}, 0)`;
}

/** An end of a `sum`'s range that is no real number: the plot's words and the facade's. */
export const reduceEndMessage = (what: string, text: string, kind: 'complex' | 'boolean') =>
  `the ends of a ${what}'s range are real numbers, and \`${text}\` is ` +
  (kind === 'complex' ? `complex; write \`re(${text})\` or \`abs(${text})\`` : 'true or false');

/** A `sum` whose terms are conditions: the plot's words and the facade's. */
export const reduceBodyMessage = (what: string, verb: string, text: string) =>
  `a ${what} ${verb} numbers, and \`${text}\` is true or false; write \`${booleanHint(text, undefined)}\``;

/** The error for a boolean read as a number (D45 B1 (f)): `what` is `*` or the function's name. */
export function booleanAsNumberMessage(what: string, condition: string, hint: string): string {
  const it = condition.length > HINT_TEXT_LIMIT ? 'this condition' : `\`${condition}\``;
  // A condition the facade has folded is the word itself.
  const is = condition === 'true' || condition === 'false' ? 'not a number' : 'true or false';
  return `${it} is ${is}, and \`${what}\` takes numbers; to choose a number write \`${hint}\``;
}
