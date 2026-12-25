import { NESTING_MAX } from '../parser/codes.js';

/**
 * The nesting limits to try in turn. The first is the one the reference
 * states; a program that overflows the call stack under it (a caller that
 * has used most of the stack, an engine with a short one) is planned again
 * with the next, so the deepest cells say so and the rest draw.
 */
const NESTING = [NESTING_MAX, 120, 30];

/** `run` on `input`, with less nesting where it overflows the call stack. */
export function withinTheStack<I extends { maxNesting?: number }, T>(
  input: I,
  run: (input: I) => T
): T {
  const limits = input.maxNesting !== undefined ? [input.maxNesting] : NESTING;
  for (const maxNesting of limits.slice(0, -1)) {
    try {
      return run({ ...input, maxNesting });
    } catch (e) {
      if (!isOverflow(e)) throw e;
    }
  }
  return run({ ...input, maxNesting: limits[limits.length - 1] });
}

/**
 * Whether `e` is the call stack overflowing (ticket 2604): a `RangeError`
 * in V8 and JavaScriptCore, an `InternalError` in Firefox, whose class the
 * others do not have. A `RangeError` of another kind is a bug.
 */
export function isOverflow(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === 'RangeError' || e.name === 'InternalError') &&
    /call stack|recursion/i.test(e.message)
  );
}
