import type { TokenRange } from './token.js';
import type { ParseCode } from './codes.js';

/**
 * Half-open character range `[start, end)` into the source string.
 * Same shape as a token's `range`. A zero-width range (`start === end`)
 * marks a position, e.g. the end of input.
 */
export type SourceRange = TokenRange;

/** Replace `range` of a text with `text`. */
export interface TextEdit {
  range: SourceRange;
  text: string;
}

/** A way out of a problem that can be applied as it is (D28). */
export interface Fix {
  /** What it does, in the imperative, with the person's names: "Write `2 * x`". */
  title: string;
  /** Edits of the text the problem's range points into. */
  edits?: readonly TextEdit[];
  /** A cell to add directly after the problem's cell. */
  addCell?: { value: string; slider?: unknown };
}

/** What a parse error carries beside its message (ticket 1452). */
export type ErrorDetail = ErrorCode & {
  /** Edits that undo this one mistake, most likely first (`repair` checks them). */
  fixes?: readonly Fix[];
  /** The text stops where more is needed, so it may be completed (`recover.ts`). */
  atEnd?: true;
};

/**
 * Which mistake it is; tests and hosts read it, never the wording. The
 * one limit of reading a text is how deep it nests.
 */
export type ErrorCode =
  | { code: ParseCode; limit?: undefined }
  | { code: 'not-supported'; limit: 'deep-nesting' };

/** Both errors of reading a text: a message, where, and the detail. */
abstract class SyntaxProblem extends Error {
  readonly range: SourceRange;
  readonly problem: ErrorCode;
  readonly fixes?: readonly Fix[];
  readonly atEnd?: true;

  /** Which mistake it is (`ErrorCode`). */
  get code(): ErrorCode['code'] {
    return this.problem.code;
  }

  constructor(message: string, range: SourceRange, detail: ErrorDetail) {
    super(message);
    this.range = range;
    const { code, limit } = detail;
    this.problem = limit ? { code, limit } : { code };
    if (detail.fixes?.length) this.fixes = detail.fixes;
    if (detail.atEnd) this.atEnd = true;
  }

  /** The same problem `by` characters further on: a text inside another. */
  moved(by: number): this {
    const shift = (r: SourceRange): SourceRange => [r[0] + by, r[1] + by];
    const fixes = this.fixes?.map(f => ({
      ...f,
      edits: f.edits?.map(e => ({ ...e, range: shift(e.range) })),
    }));
    const make = this.constructor as new (m: string, r: SourceRange, d: ErrorDetail) => this;
    return new make(this.message, shift(this.range), {
      ...this.problem,
      ...(fixes ? { fixes } : {}),
      ...(this.atEnd ? { atEnd: true } : {}),
    });
  }
}

class TokenizerError extends SyntaxProblem {
  override readonly name = 'TokenizerError';
}

class ParserError extends SyntaxProblem {
  override readonly name = 'ParserError';
}

export { TokenizerError, ParserError };
