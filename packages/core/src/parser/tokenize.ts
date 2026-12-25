import type { Token } from './types.js';
import { stringLineBreak, unknownCharacter } from './messages.js';
import { stringEnd } from './string-literal.js';

const TOKENS = {
  // `in` (D53 §3) is whole-word only, so `inf` and `index` stay identifiers.
  Keyword: /^(?:return|in)\b/,
  Boolean: /^(?:true|false)\b/,
  Imaginary: /^(?:(?:\d+|\.\d+)(\.\d+)?([eE][+-]?\d+)?i|^i(?![a-zA-Z0-9_]))/,
  Numeric: /^(?:\d+|\.\d+)(\.\d+)?([eE][+-]?\d+)?/,
  // A leading `@` makes a name the system's (D63 S1): `@time`, `@value`.
  // The sigil is part of the identifier, so `@time` and a cell named
  // `time` are different names everywhere downstream.
  Identifier: /^@?[a-zA-Z_][a-zA-Z0-9_]*/,
  // Multi-character punctuators (`:=`, `**`, `..`, `&&`, `||`, `==`, `!=`,
  // `<=`, `>=`) appear before single-character class to ensure longest match.
  // `^` is included as a single-char alias for `**` (normalized in the parser).
  // `:` separates a set-builder's element from its bindings and `∈` is an
  // alias for the keyword `in` (D53 §3); `:=` is listed first, so it still wins.
  // A single `|` is an absolute-value bar (ticket 0546); `||` still
  // tokenizes as one token, and the parser splits it into two bars where it
  // stands in operand position or closes an open bar.
  Punctuator: /^(?::=|\*\*|\.\.|&&|\|\||==?|!=?|<=?|>=?|[+\-*%/(),[\]{};^:\u2208|])/,
  // No `Unknown` catch-all: any unrecognized character triggers the
  // `unknownCharacter` error below, instead of being silently absorbed and dropping
  // the rest of the expression on the parser's floor.
};

const WHITESPACE = /^\s+/;
function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let currentIndex = 0;

  while (currentIndex < input.length) {
    const whitespaceMatch = input.slice(currentIndex).match(WHITESPACE);
    if (whitespaceMatch) {
      currentIndex += whitespaceMatch[0].length;
    }
    if (currentIndex >= input.length) {
      break;
    }

    const remainingInput = input.slice(currentIndex);
    let matched = false;

    // A string (ticket 0576): `stringEnd` says where it ends.
    if (remainingInput[0] === "'" || remainingInput[0] === '"') {
      const end = stringEnd(input, currentIndex);
      if (end === undefined) throw unknownCharacter(input, currentIndex);
      const value = input.slice(currentIndex, end);
      if (/[\r\n]/.test(value)) throw stringLineBreak(input, currentIndex, end);
      tokens.push({
        type: 'String',
        value,
        range: [currentIndex, end],
      });
      currentIndex = end;
      continue;
    }

    for (const [type, regex] of Object.entries(TOKENS)) {
      const match = remainingInput.match(regex);
      if (match && match.index === 0) {
        const value = match[0];
        tokens.push({
          type: type as Token['type'],
          value,
          range: [currentIndex, currentIndex + value.length],
        });
        currentIndex += value.length;
        matched = true;
        break;
      }
    }

    if (!matched) {
      throw unknownCharacter(input, currentIndex);
    }
  }

  return tokens;
}

export { tokenize };
