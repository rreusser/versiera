/** The errors elaboration throws, each caught where its cell is elaborated (docs/compiler.md). */

import { problemCode } from '../input.js';
import { limitProblem } from '../limits.js';
import type { LimitId } from '../limits.js';
import type { Fix, MistakeCode, ProblemCode, SourceRange } from '../input.js';
import type { AST } from '../../parser/ast.js';

export class ElaborationError extends Error {
  readonly problem: ProblemCode;

  constructor(
    message: string,
    readonly range: SourceRange | undefined,
    /** `type` where the program has no meaning (D55 §2); `resolve` otherwise. */
    readonly phase: 'resolve' | 'type',
    code: MistakeCode | ProblemCode,
    /** Changes that remove the problem (`docs/messages.md`), where one is exact. */
    readonly fixes?: readonly Fix[],
    /** The error is in the body of a function the cell calls, which `message` names. */
    readonly inlined = false
  ) {
    // The serializer writes a power `x ** 2`; a message writes it as people do.
    super(message.replaceAll(' ** ', '^'));
    this.problem = problemCode(code);
  }
}

/** Functions inlined too deep inside one another: the whole cell's problem, never one call's. */
export class TooDeep extends Error {
  constructor(readonly levels: number) {
    super();
  }
}

/** A collection whose members are not points: a value with no drawing (ticket 1342). */
export class NotDrawn extends Error {}

/**
 * For a `catch` around a form that may not apply: goes on for an error
 * that says so, and throws again anything else, a fault of ours or a
 * program too deep, which `compileProgram` plans again with less nesting.
 */
export function notApplicable(e: unknown): void {
  if (!(e instanceof ElaborationError) && !(e instanceof NotDrawn)) throw e;
}

/** A limit of the implementation (D55 §2, ticket 1336): `not-supported`. */
export function limitError(
  id: LimitId,
  range?: SourceRange,
  detail?: string,
  phase: 'resolve' | 'type' = 'type',
  instead?: string
): ElaborationError {
  const { message, ...problem } = limitProblem(id, detail, instead);
  return new ElaborationError(message, range, phase, problem);
}

/** An expression too deep once the functions it calls are written out (ticket 2604). */
export const tooDeep = (range?: SourceRange, levels?: number): ElaborationError =>
  limitError(
    'deep-nesting',
    range,
    levels === undefined ? undefined : `more than ${levels} levels`
  );

/** A set over an interval inside an expression: a limit (ticket 1344). */
export function misplaced(ast: AST): ElaborationError {
  return limitError('continuous-value', ast.range);
}

export const typeError = (message: string, ast: AST, code: MistakeCode, fixes?: readonly Fix[]) =>
  new ElaborationError(message, ast.range, 'type', code, fixes);
