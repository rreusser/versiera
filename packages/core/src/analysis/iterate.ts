/**
 * `iterate(f, x, n)`, `orbit(f, x, n)` and `fold(f, x, L)`, each with an
 * optional stopping condition `done` as its last argument (ticket 2160).
 *
 * Functions over existing values (D55 §3): a step is a function named by
 * its name (D52 §4), and a state with several parts is a tuple (D52 §3).
 *
 * - `iterate(f, x, n)`: `f` applied `n` times to `x`.
 * - `orbit(f, x, n)`: the list `[x, f(x), …, fⁿ(x)]`, `n + 1` members.
 * - `fold(f, x, L)`: `f(acc, member)` over the members of the list `L`,
 *   in order, starting from `x`.
 * - `done`: a function of the state that gives true or false. `iterate`
 *   and `fold` stop at the first state where it holds and return it; `n`
 *   (or the length of `L`) stays the bound. `orbit` keeps its `n + 1`
 *   members and repeats the state it stopped at.
 *
 * `elaborate` (`iterateValue`) makes each a tuple of `iterate` IR nodes,
 * one per component of the state, sharing their children; the code
 * generators write one bounded loop per call (`Lowerer.iterate`), and
 * the interpreters run the same loop.
 *
 * The names live here, not in the operation registry, as `flow`'s does:
 * `composeRegistry` refuses a library that defines one, and a user
 * definition shadows one with an `info`.
 */

import { ITERATE_NAMES } from '../registry/drawing-names.js';

export { ITERATE_NAMES };

export type IterateName = (typeof ITERATE_NAMES)[number];

export function isIterateName(name: string): name is IterateName {
  return (ITERATE_NAMES as readonly string[]).includes(name);
}

/** How the docs and messages write each call. */
export const ITERATE_USAGE: Record<IterateName, string> = {
  iterate: 'iterate(f, x, n)',
  orbit: 'orbit(f, x, n)',
  fold: 'fold(f, x, L)',
};

/** Messages for `iterate`, `orbit` and `fold`. */
export const ITERATE_MESSAGES = {
  arity: (name: IterateName, n: number) =>
    `\`${ITERATE_USAGE[name]}\` takes 3 arguments, or 4 with a stopping condition last, not ${n}`,
  notFunction: (name: IterateName, what: 'step' | 'condition', text: string, is: string) =>
    `the ${what} of \`${name}\` is a function, written by its name, and \`${text}\` is ${is}`,
  arguments: (name: IterateName, what: 'step' | 'condition', fn: string, m: number, n: number) =>
    `the ${what} of \`${name}\`, ${fn}, takes ${m} argument${m === 1 ? '' : 's'}; it is given ${n === 1 ? 'one, the value so far' : 'two, the value so far and the member'}`,
  point: (
    name: IterateName,
    what: 'step' | 'condition',
    text: string,
    axes: readonly string[],
    state: string
  ) =>
    `the ${what} of \`${name}\`, \`${text}\`, is a function of the point (${axes.join(', ')}), and the state is ${state}; name a function of the state`,
  shape: (name: IterateName, fn: string, returns: string, state: string) =>
    `the step of \`${name}\`, ${fn}, returns ${returns}, and the start is ${state}; a step returns the same kind of value it is given`,
  condition: (name: IterateName, fn: string, returns: string) =>
    `the stopping condition of \`${name}\`, ${fn}, returns ${returns}; it gives true or false`,
  count: (name: IterateName, text: string, is: string) =>
    `the number of steps of \`${name}\` is one real number, and \`${text}\` is ${is}`,
  countWhole: (name: string, n: string) =>
    `the number of steps of \`${name}\` is a whole number, 0 or more, not ${n}`,
  countType: (name: string, type: string) =>
    `the number of steps of \`${name}\` is a real number, not ${type}`,
  conditionType: (name: string, type: string) =>
    `the stopping condition of \`${name}\` gives true or false, not ${type}`,
  componentBoolean: (name: string) =>
    `a state of \`${name}\` holds numbers, and this step gives true or false`,
  set: (text: string) =>
    `\`fold\` runs along a list in order, and \`${text}\` is a set, which has no order; write a list, \`[…]\``,
  continuous: (text: string, is: string) =>
    `\`fold\` runs along a finite list, and \`${text}\` is ${is}`,
} as const;

/** The most steps `iterate`, `orbit` or `fold` writes out, for a state its loop does not carry. */
export const WRITTEN_STEPS_MAX = 64;
/** The most numbers the state of the loop holds. */
export const STATE_NUMBERS_MAX = 1024;
