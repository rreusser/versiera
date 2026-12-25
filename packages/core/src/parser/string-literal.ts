/**
 * String literals: what their characters are (ticket 0576, D34 §4).
 *
 * A string is written in single or double quotes and ends only at its own
 * quote: `'say "hi"'` holds `say "hi"`. Inside it a backslash escapes
 * exactly three things:
 *
 *   - the string's own quote: `'it\'s'` is `it's`, `"a \"b\""` is `a "b"`;
 *   - a backslash: `'a\\'` is `a\` (so a string can end in one);
 *   - a dollar sign: `'\$5'` is `$5`, and `'\${a}'` is the five characters
 *     `${a}`, not a placeholder (`${…}` interpolation, ticket 0469).
 *
 * Every other backslash is itself, so TeX source reads as written:
 * `tex('\alpha + \frac{1}{2}', p)` holds `\alpha + \frac{1}{2}`. Only TeX's
 * `\\` (a line break) has to be doubled: `'a \\\\ b'`.
 *
 * `stringEnd` finds where one ends, for the tokenizer: a backslash always
 * takes the next character with it, and a string inside a placeholder is
 * its own, whichever quote it has (ticket 2862). And `quoteString` writes the
 * fewest escapes that read back to the same text, so `serialize`
 * round-trips every string.
 */

import { emptyPlaceholder, unclosedPlaceholder } from './messages.js';

/** The characters a backslash escapes in a string quoted with `quote`. */
function escapes(quote: string): string {
  return `${quote}\\$`;
}

/**
 * The text of a string literal as the tokenizer matched it, quotes
 * included: its escapes read, every other backslash kept.
 */
export function readStringLiteral(raw: string): string {
  const quote = raw[0];
  const body = raw.slice(1, -1);
  const escaped = escapes(quote);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\' && i + 1 < body.length && escaped.includes(body[i + 1])) {
      out += body[++i];
    } else out += c;
  }
  return out;
}

/**
 * Escape `text` for the inside of a string quoted with `quote`, when the
 * character after it is `next` (`''` for the closing quote's position, so
 * a trailing backslash is doubled). A backslash is doubled only where it
 * would otherwise read as an escape; `${` is written `\${` so it is not
 * read as a placeholder.
 */
export function escapeStringText(text: string, quote = '"', next = ''): string {
  const escaped = escapes(quote);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const after = i + 1 < text.length ? text[i + 1] : next;
    if (c === quote) out += `\\${c}`;
    else if (c === '\\') out += after === '' || escaped.includes(after) ? '\\\\' : '\\';
    else if (c === '$' && after === '{') out += '\\$';
    else out += c;
  }
  return out;
}

/**
 * `text` as a string literal that reads back as `text`: double-quoted,
 * or single-quoted when that needs fewer escapes (`'say "hi"'`).
 */
export function quoteString(text: string, preferred: '"' | "'" = '"'): string {
  const other = preferred === '"' ? "'" : '"';
  const quote = text.includes(preferred) && !text.includes(other) ? other : preferred;
  return `${quote}${escapeStringText(text, quote, '')}${quote}`;
}

/**
 * Reading `text` from `at` inside what `open` says, innermost last (a
 * string, by its quote, or a brace), the offset after the character that
 * ends the first of them; undefined where nothing does.
 */
function endOf(text: string, at: number, open: string[]): number | undefined {
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    const top = open[open.length - 1];
    if (top === '{') {
      if (c === '{' || c === "'" || c === '"') open.push(c);
      else if (c === '}') open.pop();
    } else if (c === '\\') i++;
    else if (c === top) open.pop();
    else if (c === '$' && text[i + 1] === '{') {
      open.push('{');
      i++;
    }
    if (open.length === 0) return i + 1;
  }
  return undefined;
}

/**
 * The offset after the string literal that starts at `at`, or undefined
 * where it has no closing quote. A string in one of its `${…}` placeholders
 * may use the same quote: `'a = ${format(a, '.2f')}'` is one string. Where
 * a placeholder is not closed, the string ends at its next quote.
 */
export function stringEnd(text: string, at: number): number | undefined {
  const quote = text[at];
  const end = endOf(text, at + 1, [quote]);
  if (end !== undefined) return end;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i + 1;
  }
  return undefined;
}

/** The offset of the `}` that ends the placeholder whose source starts at `at`. */
function placeholderEnd(text: string, at: number): number {
  const end = endOf(text, at, ['{']);
  if (end !== undefined) return end - 1;
  // A string in it is not closed, which its own source says.
  let depth = 1;
  let j = at;
  for (; j < text.length; j++) {
    if (text[j] === '{') depth++;
    else if (text[j] === '}' && --depth === 0) break;
  }
  return j;
}

/** One `${…}` placeholder of a string literal: its source and where it starts. */
export interface Placeholder {
  /** The expression's text, between `${` and the matching `}`. */
  source: string;
  /** The index of `source`'s first character in the whole input. */
  offset: number;
}

/**
 * A string literal as the tokenizer matched it, quotes included, split at
 * its `${…}` placeholders (D34 §4, ticket 0469): the literal parts, escapes
 * read (`parts.length === placeholders.length + 1`), and each
 * placeholder's source. `start` is the literal's index in the input, so
 * a placeholder knows where it is. A placeholder ends at the `}` that
 * matches its `{`, so `${ {…} }` nests; `\${` is not a placeholder.
 *
 * Throws a `ParserError` for a `${` with no closing `}` (from the `${`
 * to the end of the string) and for an empty one (`${}`).
 */
export function splitStringLiteral(
  raw: string,
  start = 0
): { parts: string[]; placeholders: Placeholder[] } {
  const quote = raw[0];
  const body = raw.slice(1, -1);
  const base = start + 1;
  const escaped = escapes(quote);
  const parts: string[] = [];
  const placeholders: Placeholder[] = [];
  let text = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\' && i + 1 < body.length && escaped.includes(body[i + 1])) {
      text += body[++i];
      continue;
    }
    if (c === '$' && body[i + 1] === '{') {
      const j = placeholderEnd(body, i + 2);
      if (j >= body.length) {
        throw unclosedPlaceholder([base + i, base + body.length]);
      }
      const source = body.slice(i + 2, j);
      if (source.trim() === '') {
        throw emptyPlaceholder([base + i, base + j + 1]);
      }
      parts.push(text);
      text = '';
      placeholders.push({ source, offset: base + i + 2 });
      i = j;
      continue;
    }
    text += c;
  }
  parts.push(text);
  return { parts, placeholders };
}
