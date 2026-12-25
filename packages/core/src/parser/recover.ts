/**
 * Recovery from input that ends early (ticket 0545).
 *
 * While someone types, almost every keystroke leaves the text incomplete:
 * `y = sin(x) + ` or `a * (`. A strict parse rejects it and the cell draws
 * nothing until the text is whole again. `parseRecovering` parses
 * strictly first; only when that fails *at the end of the input* does it
 * try to complete the text, and only with insertions at the end:
 *
 *   - an operand where one is missing, the identity of the operator
 *     before it (`+`, `-` → `0`; `*`, `/`, `**`, `^` → `1`; `&&` → `true`;
 *     `||` → `false`), looking back past opening `(` and `|` and prefix
 *     signs, so `a * (` is `a * (1)` and `1 - -` is `1 - -0`;
 *   - then a closer for every bracket and bar still open, innermost first.
 *
 * An equation with nothing after its top-level `=` (`y = `, `f(x) = `) is
 * not completed: it parses to no AST with a warning and draws nothing
 * (owner, 2026-12-12: "I think `y =` should probably draw nothing").
 *
 * Before that, a token cut off at the very end (ticket 0551), which the
 * tokenizer rejects, is read whole:
 *
 *   - a trailing `.` straight after a number (`y = 1.` while typing
 *     `y = 1.5`) is dropped: `y = 1`;
 *   - an unclosed string (`text('ab`) is closed: `text('ab')`, and then
 *     completed as above (`text('ab')` still lacks its position, an
 *     error of its own). A trailing lone backslash, which would escape the
 *     quote, is read as a backslash: `'a\` is `'a\\'`.
 *
 * A `.` anywhere else (`1 . 2`, `y = .`) stays the tokenizer's error.
 *
 * Anything else stays the strict error: an operator with no identity
 * (`<`, `..`, `%`, `:=`, `!`, a sign with nothing before it such as `y = -`), an empty call (`sin(`), a trailing
 * comma (`f(x, `, `(1, `), a missing `in` or range in a set-builder, and
 * every gap that is not at the end (`1 + * 2`). The completed tokens are
 * parsed strictly again, so a completion can only make a parse succeed;
 * input that parses is never touched.
 */
import type { AST } from './ast.js';
import type { Token } from './token.js';
import type { SourceRange } from './error.js';
import { ParserError, TokenizerError } from './error.js';
import { parse, type ParseOptions } from './parse.js';
import { tokenize } from './tokenize.js';

export interface Recovery {
  /**
   * The text as it was read: the source up to its last token, then
   * `inserted`. For an equation with nothing after `=` (`emptySide`), the
   * source up to its last token, unchanged.
   */
  completed: string;
  /**
   * An equation with nothing after its top-level `=` (`y = `, `f(x) = `):
   * not completed and not an error; it draws nothing (owner, 2026-12-12:
   * "I think `y =` should probably draw nothing"). The parse has no AST.
   */
  emptySide?: true;
  /** What was appended, e.g. `' 0'` or `'1)'`. */
  inserted: string;
  /** Whether a value was made up (`1 + 0`), not only brackets and quotes closed. */
  guessed?: true;
  /** Zero-width range at the end of the last token: where the insertion goes. */
  range: SourceRange;
  /** The warning to show: "incomplete: read as `1 + 0`". */
  message: string;
}

export type RecoveredParse =
  | {
      ast: AST;
      /** Present when the text was incomplete and was completed. */
      recovery?: Recovery;
    }
  /** An equation with nothing after `=`: no AST, and a warning, not an error. */
  | { ast: null; recovery: Recovery & { emptySide: true } };

/** The identity element each binary operator takes for a missing right operand. */
const IDENTITY: Record<string, string> = {
  '+': '0',
  '-': '0',
  '*': '1',
  '/': '1',
  '**': '1',
  '^': '1',
  '&&': 'true',
  '||': 'false',
};

const CLOSER: Record<string, string> = { '(': ')', call: ')', '[': ']', '{': '}', '|': '|' };

type Role = 'operand' | 'group' | 'bar' | 'unary' | 'binary' | 'other';

const readAs = (text: string): string => `incomplete: read as \`${text}\` until you finish it`;

/**
 * Parse `source`; if it is incomplete at its end, complete it as above.
 * Throws the strict parse's error when the text cannot be completed, and
 * a tokenizer error as is unless it is a token cut off at the end.
 */
export function parseRecovering(source: string, options?: ParseOptions): RecoveredParse {
  let tokens: Token[];
  let fragment: Fragment | undefined;
  try {
    tokens = tokenize(source);
  } catch (error) {
    fragment = trailingFragment(source, error);
    if (!fragment) throw error;
    tokens = fragment.tokens;
  }
  const end = tokens.length > 0 ? tokens[tokens.length - 1].range[1] : 0;
  /** The text the tokens read as, up to their end. */
  const base = fragment?.text ?? source.slice(0, end);
  try {
    const ast = parse(tokens, options);
    if (!fragment) return { ast };
    return {
      ast,
      recovery: {
        completed: base,
        inserted: fragment.inserted,
        range: fragment.range,
        message: readAs(base),
      },
    };
  } catch (error) {
    if (!(error instanceof ParserError) || !error.atEnd) throw error;
    const last = tokens[tokens.length - 1];
    if (last && last.type === 'Punctuator' && last.value === '=' && atTopLevel(tokens)) {
      return {
        ast: null,
        recovery: {
          completed: base,
          inserted: '',
          range: fragment?.range ?? [end, end],
          emptySide: true,
          message: 'incomplete: nothing is drawn until you write a value after `=`',
        },
      };
    }
    const completion = completeTokens(tokens);
    if (!completion) throw error;
    const synthetic: Token[] = completion.values.map(value => ({
      type:
        value === 'true' || value === 'false'
          ? 'Boolean'
          : /^\d/.test(value)
            ? 'Numeric'
            : 'Punctuator',
      value,
      range: [end, end],
    }));
    let ast: AST;
    try {
      ast = parse([...tokens, ...synthetic], options);
    } catch {
      throw error;
    }
    const inserted = spell(tokens[tokens.length - 1], completion.values, completion.afterBinary);
    const completed = base + inserted;
    return {
      ast,
      recovery: {
        completed,
        inserted: (fragment?.inserted ?? '') + inserted,
        ...(synthetic.some(v => v.type !== 'Punctuator') ? { guessed: true } : {}),
        range: fragment?.range ?? [end, end],
        message: readAs(completed),
      },
    };
  }
}

/** A token cut off at the end of the input, read whole (ticket 0551). */
interface Fragment {
  /** The tokens of the text as read. */
  tokens: Token[];
  /** The text as read: the source without a trailing `.`, or with its string closed. */
  text: string;
  /** What was appended (the closing quote), or `''`. */
  inserted: string;
  /** The dropped `.`, or the zero-width end where the quote goes. */
  range: SourceRange;
}

/**
 * The fragment a tokenizer error stands for when it is a token cut off at
 * the very end: a `.` straight after a number, or an unclosed string.
 * Undefined for any other tokenizer error.
 */
function trailingFragment(source: string, error: unknown): Fragment | undefined {
  if (!(error instanceof TokenizerError)) return undefined;
  const at = error.range[0];
  const rest = source.slice(at);
  if (rest.trimEnd() === '.' && /\d/.test(source[at - 1] ?? '')) {
    try {
      const tokens = tokenize(source.slice(0, at));
      return { tokens, text: source.slice(0, at), inserted: '', range: [at, at + 1] };
    } catch {
      return undefined;
    }
  }
  const quote = rest[0];
  if (quote !== "'" && quote !== '"') return undefined;
  // A lone backslash at the end would escape the closing quote.
  const backslashes = /\\*$/.exec(rest)?.[0].length ?? 0;
  const inserted = (backslashes % 2 === 1 ? '\\' : '') + quote;
  const text = source + inserted;
  try {
    const head = tokenize(source.slice(0, at));
    const tail = tokenize(text.slice(at));
    if (tail.length !== 1 || tail[0].type !== 'String') return undefined;
    const string: Token = { type: 'String', value: tail[0].value, range: [at, source.length] };
    return { tokens: [...head, string], text, inserted, range: [source.length, source.length] };
  } catch {
    return undefined;
  }
}

/** True when no bracket is open after `tokens` (bars are not counted: `=` cannot sit inside one). */
function atTopLevel(tokens: readonly Token[]): boolean {
  let depth = 0;
  for (const token of tokens) {
    if (token.type !== 'Punctuator') continue;
    if (token.value === '(' || token.value === '[' || token.value === '{') depth++;
    else if (token.value === ')' || token.value === ']' || token.value === '}') depth--;
  }
  return depth === 0 && !tokens.some(t => t.type === 'Punctuator' && t.value === '|');
}

/**
 * The tokens to append to complete `tokens`, or `null` when the end of the
 * input is not something this pass completes. Mirrors the parser's
 * operand/operator positions and its bar rule (ticket 0546).
 */
function completeTokens(
  tokens: readonly Token[]
): { values: string[]; afterBinary: boolean } | null {
  const stack: string[] = [];
  const roles: Role[] = [];
  let expectOperand = true;

  for (const token of tokens) {
    const v = token.value;
    if (token.type !== 'Punctuator') {
      // `return` and `in` are followed by an operand; the rest are operands.
      const keyword = token.type === 'Keyword';
      roles.push(keyword ? 'other' : 'operand');
      expectOperand = keyword;
      continue;
    }
    if (v === '(') {
      stack.push(expectOperand ? '(' : 'call');
      roles.push(expectOperand ? 'group' : 'other');
      expectOperand = true;
    } else if (v === '[' || v === '{') {
      stack.push(v);
      roles.push('other');
      expectOperand = true;
    } else if (v === ')' || v === ']' || v === '}') {
      const open = stack.pop();
      if (!open || CLOSER[open] !== v) return null;
      roles.push('operand');
      expectOperand = false;
    } else if (v === '|' || (v === '||' && (expectOperand || stack.at(-1) === '|'))) {
      const bars = v.length;
      if (expectOperand) {
        for (let k = 0; k < bars; k++) stack.push('|');
        roles.push('bar');
      } else {
        for (let k = 0; k < bars; k++) {
          if (stack.pop() !== '|') return null;
        }
        roles.push('operand');
      }
    } else if (expectOperand && (v === '-' || v === '+' || v === '!')) {
      roles.push(v === '!' ? 'other' : 'unary');
    } else {
      // A binary operator, or a separator (`,`, `;`, `:`, `:=`, `∈`).
      roles.push(v in IDENTITY ? 'binary' : 'other');
      expectOperand = true;
    }
  }

  const out: string[] = [];
  if (expectOperand && tokens.length > 0 && tokens[tokens.length - 1].value !== ';') {
    let k = tokens.length - 1;
    while (k >= 0 && (roles[k] === 'group' || roles[k] === 'bar' || roles[k] === 'unary')) k--;
    if (k < 0 || roles[k] !== 'binary') return null;
    out.push(IDENTITY[tokens[k].value]);
  }
  for (let k = stack.length - 1; k >= 0; k--) out.push(CLOSER[stack[k]]);
  if (out.length === 0) return null;
  return { values: out, afterBinary: roles[roles.length - 1] === 'binary' };
}

/**
 * The inserted text: a space before an operand that directly follows a
 * binary operator (`1 + 0`), except after `^` (`x^1`).
 */
function spell(last: Token, values: readonly string[], afterBinary: boolean): string {
  const spaced = afterBinary && last.value !== '^';
  return (spaced ? ' ' : '') + values.join('');
}
