/**
 * Syntax highlighting for the site's code (ticket 2113): pure functions
 * from source text to HTML, no dependency.
 *
 * Four languages: `json`, `js` (also `javascript`, `ts`, `typescript`),
 * `wgsl`, and `versiera`, the expression language, which is tokenized by
 * `@versiera/core`'s own `tokenize` so the colors cannot disagree with
 * the parser. Inside `json`, the string of a `value` key is highlighted
 * as an expression. Any other language comes back escaped and plain.
 *
 * Each token is a `<span class="hl-…">`; the colors are the `--hl-…`
 * custom properties in `style.css`, a light and a dark set. Every
 * character of the source is in the output, escaped, in order.
 */
import { tokenize } from '@versiera/core';

/** What a token is; its class is `hl-<kind>`. */
export type TokenKind =
  | 'key'
  | 'string'
  | 'number'
  | 'keyword'
  | 'literal'
  | 'function'
  | 'type'
  | 'comment'
  | 'operator'
  | 'punctuation'
  /** An `@` name, the system's (D63). */
  | 'system';

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const span = (kind: TokenKind | null, text: string): string =>
  kind === null || text === ''
    ? escapeHtml(text)
    : `<span class="hl-${kind}">${escapeHtml(text)}</span>`;

/** The languages `highlight` colors, by the names a fence may give. */
const LANGUAGES: Record<string, (code: string) => string> = {
  json: highlightJson,
  js: highlightJs,
  javascript: highlightJs,
  ts: highlightJs,
  typescript: highlightJs,
  wgsl: highlightWgsl,
  versiera: highlightExpression,
};

/** The language `lang` names, or undefined when `highlight` leaves it plain. */
export function languageOf(lang: string | undefined): string | undefined {
  const name = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
  return name in LANGUAGES ? name : undefined;
}

/** `code` as HTML, highlighted when `lang` is a language above, else escaped. */
export function highlight(code: string, lang: string | undefined): string {
  const name = languageOf(lang);
  return name === undefined ? escapeHtml(code) : LANGUAGES[name](code);
}

// ---- the expression language ----

const OPERATOR = /^(?::=|\*\*|\.\.|&&|\|\||==?|!=?|<=?|>=?|[+\-*%/^:∈|])$/;

/**
 * An expression, by the parser's tokenizer. A character the tokenizer
 * does not know (an ellipsis in prose, `→`) stays plain text and the
 * rest is still highlighted.
 */
export function highlightExpression(code: string): string {
  let out = '';
  let at = 0;
  while (at < code.length) {
    const rest = code.slice(at);
    let tokens;
    let stop = rest.length;
    try {
      tokens = tokenize(rest);
    } catch (e) {
      const range = (e as { range?: [number, number] }).range;
      if (!range) return out + escapeHtml(rest);
      stop = range[0];
      tokens = tokenize(rest.slice(0, stop));
    }
    let i = 0;
    tokens.forEach((t, k) => {
      out += escapeHtml(rest.slice(i, t.range[0]));
      out += span(expressionKind(t.type, t.value, tokens[k + 1]?.value), t.value);
      i = t.range[1];
    });
    out += escapeHtml(rest.slice(i, stop));
    if (stop === rest.length) break;
    // The unknown character, whole if it is a surrogate pair.
    const width = (rest.codePointAt(stop) ?? 0) > 0xffff ? 2 : 1;
    out += escapeHtml(rest.slice(stop, stop + width));
    at += stop + width;
  }
  return out;
}

function expressionKind(type: string, value: string, next: string | undefined): TokenKind | null {
  switch (type) {
    case 'Numeric':
    case 'Imaginary':
      return 'number';
    case 'String':
      return 'string';
    case 'Boolean':
      return 'literal';
    case 'Keyword':
      return 'keyword';
    case 'Identifier':
      if (value.startsWith('@')) return 'system';
      return next === '(' ? 'function' : null;
    case 'Punctuator':
      return OPERATOR.test(value) ? 'operator' : 'punctuation';
    default:
      return null;
  }
}

// ---- a scanner for the other three ----

type Rule = [
  RegExp,
  TokenKind | null | ((text: string, src: string, end: number) => TokenKind | null),
];

/** Runs `rules` (sticky regexes, first match wins) over `code`. */
function scan(code: string, rules: readonly Rule[]): string {
  let out = '';
  let at = 0;
  let plain = '';
  outer: while (at < code.length) {
    for (const [re, kind] of rules) {
      re.lastIndex = at;
      const m = re.exec(code);
      if (m && m[0].length > 0) {
        out += escapeHtml(plain);
        plain = '';
        const end = at + m[0].length;
        out += span(typeof kind === 'function' ? kind(m[0], code, end) : kind, m[0]);
        at = end;
        continue outer;
      }
    }
    plain += code[at];
    at += 1;
  }
  return out + escapeHtml(plain);
}

/** Whether the next non-space character after `end` is `c`. */
const followedBy = (src: string, end: number, c: string): boolean => {
  const m = /\s*/y;
  m.lastIndex = end;
  m.exec(src);
  return src[m.lastIndex] === c;
};

// ---- JSON ----

const JSON_STRING = /"(?:[^"\\\n]|\\.)*"?/y;

/**
 * JSON: keys, strings, numbers, literals and punctuation. The string of
 * a `value` key is an expression (a cell's value), highlighted as one
 * between its quotes when it has no escapes.
 */
export function highlightJson(code: string): string {
  let out = '';
  let at = 0;
  let lastKey: string | null = null;
  const rules: [RegExp, TokenKind | null][] = [
    [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, 'number'],
    [/(?:true|false|null)\b/y, 'literal'],
    [/[{}[\],:]/y, 'punctuation'],
    [/\s+/y, null],
  ];
  outer: while (at < code.length) {
    JSON_STRING.lastIndex = at;
    const s = JSON_STRING.exec(code);
    if (s) {
      const end = at + s[0].length;
      if (followedBy(code, end, ':')) {
        out += span('key', s[0]);
        lastKey = s[0];
      } else if (
        lastKey === '"value"' &&
        !s[0].includes('\\') &&
        s[0].length >= 2 &&
        s[0].endsWith('"')
      ) {
        out += `<span class="hl-string">"</span>${highlightExpression(s[0].slice(1, -1))}<span class="hl-string">"</span>`;
      } else {
        out += span('string', s[0]);
      }
      at = end;
      continue;
    }
    for (const [re, kind] of rules) {
      re.lastIndex = at;
      const m = re.exec(code);
      if (m) {
        if (m[0] === ',' || m[0] === '{' || m[0] === '}') lastKey = null;
        out += span(kind, m[0]);
        at += m[0].length;
        continue outer;
      }
    }
    out += escapeHtml(code[at]);
    at += 1;
  }
  return out;
}

// ---- JavaScript and TypeScript ----

const JS_KEYWORDS = new Set(
  (
    'as async await break case catch class const continue default delete do else export ' +
    'extends finally for from function if import in instanceof interface let new of return ' +
    'static switch throw try type typeof var void while yield'
  ).split(' ')
);
const JS_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'this', 'NaN', 'Infinity']);

const jsWord = (word: string, src: string, end: number): TokenKind | null => {
  if (JS_KEYWORDS.has(word)) return 'keyword';
  if (JS_LITERALS.has(word)) return 'literal';
  if (followedBy(src, end, '(')) return 'function';
  if (/^[A-Z]/.test(word)) return 'type';
  return null;
};

const JS_RULES: Rule[] = [
  [/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y, 'comment'],
  [/'(?:[^'\\\n]|\\.)*'?|"(?:[^"\\\n]|\\.)*"?|`(?:[^`\\]|\\[\s\S])*`?/y, 'string'],
  [/(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)n?\b/y, 'number'],
  [/[A-Za-z_$][\w$]*/y, jsWord],
  [/=>|[=+\-*/%<>!&|?:^~]+/y, 'operator'],
  [/[{}()[\];,.]/y, 'punctuation'],
];

/** JavaScript (and the TypeScript the site shows): a lexical highlight, no regex literals. */
export function highlightJs(code: string): string {
  return scan(code, JS_RULES);
}

// ---- WGSL ----

const WGSL_KEYWORDS = new Set(
  (
    'alias break case const const_assert continue continuing default diagnostic discard else ' +
    'enable fn for if let loop override requires return struct switch var while'
  ).split(' ')
);
const WGSL_TYPE =
  /^(?:bool|f16|f32|i32|u32|vec[234][fhiu]?|mat[234]x[234][fh]?|array|atomic|ptr|sampler(?:_comparison)?|texture_\w+)$/;

const wgslWord = (word: string, src: string, end: number): TokenKind | null => {
  if (WGSL_KEYWORDS.has(word)) return 'keyword';
  if (word === 'true' || word === 'false') return 'literal';
  if (WGSL_TYPE.test(word)) return 'type';
  if (followedBy(src, end, '(')) return 'function';
  return null;
};

const WGSL_RULES: Rule[] = [
  [/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y, 'comment'],
  [/@[A-Za-z_]\w*/y, 'keyword'],
  [/(?:0[xX][\da-fA-F]+|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)[fhiu]?/y, 'number'],
  [/[A-Za-z_]\w*/y, wgslWord],
  [/->|[=+\-*/%<>!&|^~]+/y, 'operator'],
  [/[{}()[\];,.:]/y, 'punctuation'],
];

/** WGSL: keywords, attributes, types, calls, numbers and comments. */
export function highlightWgsl(code: string): string {
  return scan(code, WGSL_RULES);
}
