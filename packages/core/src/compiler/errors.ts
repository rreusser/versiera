/**
 * Compiler error types.
 */

import type { CompilationTarget } from '@versiera/mathlib';
import { formatArities, libraryHintFor } from '../registry/library-hints.js';

/**
 * Why codegen could not emit a call:
 *
 * - `not-registered` — no operation of that name is in the registry at all.
 * - `no-target-impl` — the operation is registered, but none of its
 *   signatures has an implementation for the requested target.
 * - `wrong-arity` — the operation is registered, but no signature takes
 *   the number of arguments given (`sin(x, x, x)`).
 * - `no-signature` — the operation is registered, but no signature takes
 *   these argument types: a complex argument to a real-only function
 *   (`floor(z)`). Every checked target reports it the same way (ticket
 *   0233), so a complex value never silently reaches a real implementation.
 */
export type MissingEmitReason =
  | 'not-registered'
  | 'no-target-impl'
  | 'wrong-arity'
  | 'no-signature';

/**
 * Thrown at codegen time when a function call cannot be emitted for the
 * requested target (decision D4). Partial target coverage is by design —
 * `besselj0` has no WGSL implementation — but the failure must be loud and
 * name the missing combination, not surface later as a shader compile error.
 */
export class MissingEmitError extends Error {
  readonly operation: string;
  readonly argTypes: readonly string[];
  readonly target: CompilationTarget;
  readonly reason: MissingEmitReason;
  /** Targets that do have an implementation of `operation` (empty if not registered). */
  readonly availableTargets: readonly CompilationTarget[];
  /** Argument counts the registered signatures accept (`wrong-arity` only; else empty). */
  readonly expectedArities: readonly number[];
  /**
   * The same problem worded for the person who wrote the call (ticket
   * 0260): `nosuchfn is not a known function`, `sin takes 1 argument,
   * not 3`. No argument types the user did not write and no target
   * names; `message` keeps those for callers of the compiler.
   */
  readonly userMessage: string;

  constructor(opts: {
    operation: string;
    argTypes: readonly string[];
    target: CompilationTarget;
    reason: MissingEmitReason;
    availableTargets?: readonly CompilationTarget[];
    expectedArities?: readonly number[];
    /** The fewest arguments a variadic signature takes (ticket 0510). */
    variadicArity?: number;
  }) {
    const signature = `${opts.operation}(${opts.argTypes.join(', ')})`;
    const available = opts.availableTargets ?? [];
    const expected = opts.expectedArities ?? [];
    const given = opts.argTypes.length;
    const message =
      opts.reason === 'not-registered'
        ? `No operation \`${signature}\` registered; cannot emit for target \`${opts.target}\`.` +
          withHint(libraryHintFor(opts.operation))
        : opts.reason === 'wrong-arity'
          ? `\`${opts.operation}\` called with ${given} argument${given === 1 ? '' : 's'}, ` +
            `but it takes ${formatArities(expected, opts.variadicArity)}; cannot emit for target \`${opts.target}\`.`
          : opts.reason === 'no-signature'
            ? `\`${opts.operation}\` has no signature for \`${signature}\`; ` +
              `cannot emit for target \`${opts.target}\`.`
            : `Operation \`${signature}\` has no \`${opts.target}\` implementation` +
              (available.length > 0
                ? ` (available targets: ${available.join(', ')}).`
                : ' (no targets available).');
    super(message);
    this.name = 'MissingEmitError';
    this.operation = opts.operation;
    this.argTypes = opts.argTypes;
    this.target = opts.target;
    this.reason = opts.reason;
    this.availableTargets = available;
    this.expectedArities = expected;
    this.userMessage = userMessageFor(
      opts.operation,
      opts.reason,
      opts.argTypes,
      opts.target,
      expected,
      opts.variadicArity
    );
  }
}

/** Something the language has and a target has no code for, besides a function (`flow` in a shader). */
export class NoTargetFormError extends Error {}

/** Whether codegen threw because the target cannot say this, and not for a fault. */
export function hasNoTargetForm(err: unknown): boolean {
  return err instanceof NoTargetFormError || isMissingEmitError(err);
}

/** Where a target runs, in the words of someone writing cells. */
function targetInUserTerms(target: CompilationTarget): string {
  return target === 'wgsl' ? 'on the GPU' : 'on the CPU';
}

function userMessageFor(
  name: string,
  reason: MissingEmitReason,
  argTypes: readonly string[],
  target: CompilationTarget,
  expected: readonly number[],
  variadicArity?: number
): string {
  const given = argTypes.length;
  switch (reason) {
    case 'not-registered':
      return `\`${name}\` is not a known function` + withSentence(libraryHintFor(name));
    case 'wrong-arity':
      return `\`${name}\` takes ${formatArities(expected, variadicArity)}, not ${given}`;
    case 'no-signature':
      return argTypes.includes('complex')
        ? `\`${name}\` takes real numbers, and this argument is complex`
        : `\`${name}\` does not take arguments of these kinds`;
    case 'no-target-impl':
      return `\`${name}\` can't run ${targetInUserTerms(target)} yet`;
  }
}

function withHint(hint: string | null): string {
  return hint === null ? '' : ` ${hint}`;
}

export function isMissingEmitError(err: unknown): err is MissingEmitError {
  return err instanceof Error && err.name === 'MissingEmitError';
}

/** A hint as a following sentence of a user message, or nothing. */
function withSentence(hint: string | null): string {
  return hint === null ? '' : `. ${hint}`;
}
