/**
 * `flow(F, p, t)` (ADR D52 §8, D46; tickets 1070, 1347).
 *
 * A function: the state at time `t` of the system whose state moves at
 * rate `F(state)` and is `p` at time 0, a tuple as long as `p`.
 * `elaborate` (`flowValue`) makes it a tuple of `flow` nodes, the
 * evaluator integrates it (`evaluator/flow-value.ts`, and the trajectory
 * sweep `evaluator/flow-sweep.ts` over an interval of times).
 *
 * - `F`: a function of n numbers returning n, by its name; or an
 *   expression in the view's axes, the function of the point it is
 *   everywhere (D52 §4).
 * - `p`: a number or a tuple of numbers.
 * - `t`: a number.
 *
 * The name lives here, not in the operation registry, as D34's
 * constructors do (`drawings.ts`). It shares their namespace:
 * `composeRegistry` refuses a library that defines it, and a user
 * definition of `flow` shadows it with an `info`.
 */

import { FLOW_NAME } from '../registry/drawing-names.js';

export { FLOW_NAME };

/** How the docs and messages write a call. */
export const FLOW_USAGE = 'flow(F, p, t)';

export function isFlowName(name: string): boolean {
  return name === FLOW_NAME;
}

/** Messages for `flow` (D52 §8, D46). */
export const FLOW_MESSAGES = {
  arity: (n: number) =>
    `\`${FLOW_USAGE}\` takes 3 arguments, the field, the start and the time, not ${n}`,
  field: 'the field of `flow` is a function of the state that returns numbers, not true or false',
  fieldNotReal: (text: string) => `the field of \`flow\` is real, and ${text} is not`,
  /** A field in the axes that is one real number or a boolean (ticket 1366). */
  fieldNumber: (text: string, axes: string, boolean = false) =>
    `the field of \`flow\` in the axes is the rate of the point (${axes}), a tuple with one component per axis, and ${text} is ${boolean ? 'true or false' : 'one real number'}`,
  /** A complex field `f(z)` in a view with no complex plane (ticket 1076). */
  complexPlane: (text: string) =>
    `${text} is a complex field \`f(z)\`, and a complex field needs the view's complex plane`,
  /** `what` says what the time is instead: "complex", "a tuple of 2 numbers". */
  timeNotReal: (text: string, what: string) =>
    `the time of \`flow\` must be one real number, and \`${text}\` is ${what}`,
} as const;

/**
 * A field of `flow` written as one expression in the axes (ticket 1366):
 * only its type says what it is. In a view with a complex plane,
 * elaboration makes it `(re(f), im(f))` and marks the flow `complex`:
 * complex, it is the field `ż = f(z)` (D46 V9, D52 §3, ticket 1076).
 * Without a complex plane it stays one component over the axes' state.
 * Real or boolean, it is not the rate of the point, a `type` error; so is
 * a complex one without a complex plane. Undefined for any other field.
 *
 * `field0` is the field's first component, typed: `re(f)` for a complex
 * flow, `f` itself otherwise.
 */
export function scalarFieldProblem<
  N extends { readonly ann: { readonly type: 'real' | 'complex' | 'boolean' } },
>(
  flow: { readonly field: readonly unknown[]; readonly state: readonly unknown[]; complex?: true },
  field0: N,
  text: string,
  axes: string
): { message: string } | undefined {
  const written = complexFieldOf(flow, field0) ?? field0;
  const type = written.ann.type;
  if (flow.complex) {
    return type === 'complex'
      ? undefined
      : { message: FLOW_MESSAGES.fieldNumber(text, axes, type === 'boolean') };
  }
  if (flow.field.length === flow.state.length) return undefined;
  if (type === 'complex') return { message: FLOW_MESSAGES.complexPlane(text) };
  return { message: FLOW_MESSAGES.fieldNumber(text, axes, type === 'boolean') };
}

/** The `f` of a complex flow's first component `re(f)`. */
function complexFieldOf<N>(flow: { complex?: true }, field0: N): N | undefined {
  const n = field0 as { op?: string; args?: readonly N[] };
  return flow.complex && n.op === 'call' && n.args?.length === 1 ? n.args[0] : undefined;
}
