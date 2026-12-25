/**
 * What the parser says (ticket 1452): each way a text can fail to parse,
 * as an error with its code, its message and the edits that undo it.
 * The standard is `docs/messages.md`; every message here has a case in
 * `packages/docs/messages/parse.json`.
 */

import { ParserError, TokenizerError, type Fix, type SourceRange } from './error.js';
import { NESTING_LIMIT, type ParseCode } from './codes.js';
import type { Token } from './types.js';

type Range = SourceRange;

const replace = (title: string, range: Range, text: string): Fix => ({
  title,
  edits: [{ range, text }],
});
const write = (text: string, range: Range, to = text): Fix =>
  replace(`Write \`${text}\``, range, to);
const remove = (what: string, range: Range): Fix => replace(`Delete \`${what}\``, range, '');

/** An expression nested more than `levels` deep: a limit (D55 §2, ticket 2604). */
export function tooDeep(levels: number, range: Range): ParserError {
  const { short, instead } = NESTING_LIMIT;
  return new ParserError(
    `${short} is not supported yet (more than ${levels} levels); ${instead}`,
    range,
    { code: 'not-supported', limit: 'deep-nesting' }
  );
}

/** A site no text can reach. */
export function internal(what: string, range: Range = [0, 0]): ParserError {
  return new ParserError(`this is a bug in Versiera, not in the plot: ${what}`, range, {
    code: 'internal-error',
  });
}

// ---- Characters ----------------------------------------------------------

/** Signs other keyboards and word processors write, and what the language writes. */
const SIGNS: Readonly<Record<string, string>> = {
  '×': '*',
  '·': '*',
  '⋅': '*',
  '∗': '*',
  '÷': '/',
  '−': '-',
  '–': '-',
  '—': '-',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '∧': '&&',
  '∨': '||',
  '¬': '!',
  '²': '^2',
  '³': '^3',
  '…': '..',
  '&': '&&',
};

const GREEK =
  'α alpha β beta γ gamma δ delta ε epsilon ζ zeta η eta θ theta ι iota κ kappa λ lambda μ mu ν nu ξ xi ο omicron π pi ρ rho ς sigma σ sigma τ tau υ upsilon φ phi χ chi ψ psi ω omega'.split(
    ' '
  );
const GREEK_NAMES: ReadonlyMap<string, string> = new Map(
  GREEK.flatMap((letter, k) => {
    if (k % 2 === 1) return [];
    const name = GREEK[k + 1];
    return [
      [letter, name],
      [letter.toUpperCase(), name[0].toUpperCase() + name.slice(1)],
    ] as const;
  })
);

const CURLY: Readonly<Record<string, string>> = { '‘': "'", '’': "'", '“': '"', '”': '"' };
const INVISIBLE = /^[\u200b-\u200f\u2028-\u202e\u2060-\u2064\u00ad]/;

const CHOICE = 'a choice is written `if(condition, value, otherwise)`, as in `if(x > 0, 1, 2)`';

/**
 * The string `[start, end)` of `source` goes over a line break (ticket
 * 2869). Marks its first line; the fix writes each break, with the spaces
 * round it, as one space.
 */
export function stringLineBreak(source: string, start: number, end: number): TokenizerError {
  const edits = [...source.slice(start, end).matchAll(/[ \t]*[\r\n]\s*/g)].map(m => ({
    range: [start + m.index, start + m.index + m[0].length] as Range,
    text: ' ',
  }));
  return new TokenizerError(
    'a string cannot have a line break in it; close it on the line it starts on',
    [start, edits[0].range[0]],
    { code: 'string-line-break', fixes: [{ title: 'Put it on one line', edits }] }
  );
}

/** The text at `at` starts with a character the language does not use. */
export function unknownCharacter(source: string, at: number): TokenizerError {
  const char = String.fromCodePoint(source.codePointAt(at) ?? 0);
  const here: Range = [at, at + char.length];
  const rest = source.slice(at);
  const before = source.slice(0, at);
  const error = (message: string, code: ParseCode, fixes: Fix[] = [], range = here) =>
    new TokenizerError(message, range, { code, fixes });

  if (char === "'" || char === '"') {
    return error(
      `the string that starts here has no closing \`${char}\`; write one where the string ends`,
      'unclosed-string'
    );
  }
  if (char in CURLY) {
    const edits = [...source.matchAll(/[‘’“”]/g)].map(m => ({
      range: [m.index, m.index + 1] as Range,
      text: CURLY[m[0]],
    }));
    return error(
      `\`${char}\` is a curly quote; a string is written with straight ones, such as \`'peak'\``,
      'unknown-character',
      [{ title: 'Write straight quotes', edits }]
    );
  }
  if (char === '`') {
    const edits = [...source.matchAll(/`/g)].map(m => ({
      range: [m.index, m.index + 1] as Range,
      text: "'",
    }));
    return error("a string is written in straight quotes, such as `'peak'`", 'unknown-character', [
      { title: 'Write straight quotes', edits },
    ]);
  }
  if (INVISIBLE.test(char)) {
    const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
    return error(
      `there is an invisible character here (${code}), perhaps from a copied text; delete it`,
      'unknown-character',
      [replace('Delete the invisible character', here, '')]
    );
  }
  if (char in SIGNS) {
    const sign = SIGNS[char];
    return error(`\`${char}\` is written \`${sign}\``, 'unknown-character', [write(sign, here)]);
  }
  const greek = GREEK_NAMES.get(char);
  if (greek) {
    return error(
      `a Greek letter is spelled out; write \`${greek}\` for \`${char}\``,
      'greek-letter',
      [write(greek, here)]
    );
  }
  if (char === '\\') {
    const name = /^\\([a-zA-Z]+)/.exec(rest)?.[1];
    return error(
      name
        ? `write \`${name}\` without the \`\\\`, which belongs only in the text of \`tex\``
        : '`\\` belongs only in a string, such as the text of `tex`; to divide write `/`',
      'unknown-character',
      [name ? write(name, here, '') : write('/', here)]
    );
  }
  if (char === '#') {
    const hex = /^#[0-9a-fA-F]{3,8}(?![a-zA-Z0-9_])/.exec(rest)?.[0];
    return error(
      hex
        ? `a color is written in quotes: \`'${hex}'\``
        : "`#` has no meaning here; delete it, or for a color write it in quotes, as in `'#f80'`",
      'unquoted-color',
      hex ? [write(`'${hex}'`, [at, at + hex.length])] : []
    );
  }
  if (char === '?') {
    return error(CHOICE, 'choice-form');
  }
  if (char === '.') {
    const part = /^\.([a-zA-Z_][a-zA-Z0-9_]*)/.exec(rest)?.[1];
    const object = /([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(before)?.[1];
    if (part && object === 'Math') {
      return error(`functions are written without \`Math.\`: \`${part}\``, 'part-with-dot', [
        write(part, [at - 4, at + 1], ''),
      ]);
    }
    if (part && object) {
      const k = ['x', 'y', 'z'].indexOf(part);
      return error(
        (k < 0
          ? `a point has no part named \`${part}\`; its parts are read`
          : 'a part of a point is read') +
          ` by number: \`${object}[0]\` is the first and \`${object}[1]\` the second`,
        'part-with-dot',
        k < 0 ? [] : [write(`${object}[${k}]`, [at, at + 1 + part.length], `[${k}]`)]
      );
    }
    const number = /(\d+)$/.exec(before)?.[1];
    return error(
      number
        ? `\`${number}.\` needs a digit after the point: write \`${number}.0\`, or \`${number}\``
        : '`.` stands only inside a number, such as `0.5`, or twice in a range, such as `0..10`',
      'unknown-character',
      number ? [write(number, here, '')] : []
    );
  }
  if (char === '@') {
    return error(
      '`@` begins the name of a system value, such as `@time`; write the name after it',
      'unknown-character'
    );
  }
  if (/\p{L}/u.test(char)) {
    return error(
      `\`${char}\` is not used in names; write letters from a to z, digits and \`_\`, as in \`size_1\``,
      'unknown-character'
    );
  }
  return error(
    char === '$'
      ? '`$` has no meaning in an expression; delete it'
      : `\`${char}\` has no meaning in an expression; put an operator such as \`+\` or \`*\` in its place, or delete it`,
    'unknown-character',
    char === '$' ? [remove(char, here)] : []
  );
}

// ---- Between values --------------------------------------------------------

const range = (t: Token): Range => [t.range[0], t.range[1]];
const isValue = (t: Token): boolean =>
  ['Numeric', 'Imaginary', 'Boolean', 'String', 'Identifier'].includes(t.type);
const OPENERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '|': '|' };
const CLOSERS = new Set([')', ']', '}']);

/** Whether a value can begin with `t` right after another. */
function beginsValue(t: Token): boolean {
  return isValue(t) || (t.type === 'Punctuator' && (t.value === '(' || t.value === '{'));
}

/**
 * `token` and the values written against it, as one product: `2x` in
 * `sin 2x` is `2 * x`. Undefined where a power or a bracket follows, and
 * what the function takes is anyone's guess.
 */
function touchingRun(
  tokens: readonly Token[],
  token: Token
): { text: string; end: number } | undefined {
  let k = tokens.indexOf(token);
  const words = [token.value];
  while (tokens[k + 1]?.range[0] === tokens[k].range[1] && isValue(tokens[k + 1])) {
    words.push(tokens[++k].value);
  }
  if (['^', '**', '(', '['].includes(tokens[k + 1]?.value)) return undefined;
  return { text: words.join(' * '), end: tokens[k].range[1] };
}

/** The `2` of `x^2`, where `token` is the `x` and the power is one value. */
function powerAfter(
  tokens: readonly Token[],
  token: Token
): { exponent: string; end: number } | undefined {
  const k = tokens.indexOf(token);
  const [sign, exponent, next] = [tokens[k + 1], tokens[k + 2], tokens[k + 3]];
  if (!['^', '**'].includes(sign?.value) || !exponent || !isValue(exponent)) return undefined;
  if (next && (isValue(next) || ['(', '[', '^', '**'].includes(next.value))) return undefined;
  return { exponent: exponent.value, end: exponent.range[1] };
}

/** Whether the parentheses `token` is in end a definition's left side: `f(x y) := …`. */
function isParameters(tokens: readonly Token[], token: Token): boolean {
  let depth = 0;
  for (let k = tokens.indexOf(token); k < tokens.length; k++) {
    if (tokens[k].value === '(') depth++;
    else if (tokens[k].value === ')' && depth-- === 0) return tokens[k + 1]?.value === ':=';
  }
  return false;
}

/** Where a token that cannot follow a value stands. */
export interface Leftover {
  /** The token before it. */
  previous: Token | undefined;
  /** The token. */
  token: Token;
  /** Every token of the text. */
  tokens: readonly Token[];
  /** The innermost bracket open here. */
  open?: Token;
  /** Whether a name is a function of a loaded library. */
  isFunction: (name: string) => boolean;
}

/** What `token` means after a complete value, where nothing the grammar reads can follow it. */
export function leftover({ previous, token, tokens, open, isFunction }: Leftover): ParserError {
  const here = range(token);
  const error = (message: string, code: ParseCode, fixes: Fix[] = [], at = here) =>
    new ParserError(message, at, { code, fixes });
  const closer = open ? OPENERS[open.value] : undefined;
  const v = token.value;

  const later = tokens.slice(tokens.indexOf(token) + 1).some(t => t.value.startsWith('|'));
  if (previous && (beginsValue(token) || (v === '|' && later))) {
    const gap: Range = [previous.range[1], token.range[0]];
    const times = replace('Put `*` between them', gap, ' * ');
    if (previous.value === 'if') return error(CHOICE, 'choice-form', [], range(previous));
    const word = { and: '&&', or: '||', ...(closer && closer !== ')' ? { for: ':' } : {}) }[v];
    if (word) {
      return error(`\`${v}\` is written \`${word}\``, 'foreign-sign', [write(word, here)]);
    }
    const names = previous.type === 'Identifier' && token.type === 'Identifier';
    const pair = names ? `\`${previous.value}, ${v}\`` : undefined;
    if (closer === ')' && isParameters(tokens, token)) {
      return error(
        pair ? `a comma goes between two names; write ${pair}` : 'a comma goes between two names',
        'missing-operator',
        [replace('Put `,` between them', gap, ', ')]
      );
    }
    // `sum(k k in 1..3)`: the second begins a clause, which a product cannot.
    if (closer && tokens[tokens.indexOf(token) + 1]?.value === 'in') {
      return error(`a comma goes before \`${v} in …\``, 'missing-operator', [
        replace('Put `,` before it', gap, ', '),
      ]);
    }
    // `x sin(x)`, `sin (x)`: what follows is more than the one word.
    const called = isValue(token) && tokens[tokens.indexOf(token) + 1]?.value === '(';
    if (!isValue(previous) || !isValue(token) || called) {
      return closer
        ? error(
            'two values stand side by side with nothing between them; put `*` there to multiply them, or `,` for two values',
            'missing-operator',
            [times, replace('Put `,` between them', gap, ', ')]
          )
        : error(
            'two values stand side by side with no operator between them; to multiply them put `*` there',
            'missing-operator',
            [times]
          );
    }
    const [a, b] = [previous.value, v];
    if (previous.type === 'Identifier' && isFunction(a)) {
      const argument = touchingRun(tokens, token);
      const power = argument ? undefined : powerAfter(tokens, token);
      if (power) {
        const { exponent, end } = power;
        const [inside, outside] = [`${a}(${b}^${exponent})`, `${a}(${b})^${exponent}`];
        const all: Range = [previous.range[0], end];
        return error(
          `the argument of \`${a}\` goes in parentheses: \`${inside}\` takes the power first, and \`${outside}\` takes \`${a}\` first`,
          'call-without-parentheses',
          [write(inside, all), write(outside, all)]
        );
      }
      if (!argument) {
        return error(
          `\`${a}\` is a function, and its argument goes in parentheses, as in \`${a}(x)\``,
          'call-without-parentheses'
        );
      }
      const call = `${a}(${argument.text})`;
      return error(
        `\`${a}\` is a function, and its argument goes in parentheses: \`${call}\``,
        'call-without-parentheses',
        [write(call, [previous.range[0], argument.end])]
      );
    }
    const multiply = { ...times, title: `Write \`${a} * ${b}\`` };
    if (previous.type === 'String' || token.type === 'String') {
      const strings = previous.type === token.type;
      const pair = `${a} + ${b}`;
      if (strings && pair.length <= 40 && !pair.includes('`')) {
        return error(
          `two strings stand side by side; write \`${pair}\` to join them, or \`[${a}, ${b}]\` for a list`,
          'missing-operator',
          closer
            ? [write(`${a}, ${b}`, gap, ', '), write(pair, gap, ' + ')]
            : [write(pair, gap, ' + ')]
        );
      }
      return error(
        'a string stands beside another value; `,` goes between two values in brackets, and `+` joins two strings',
        'missing-operator',
        closer ? [replace('Put `,` between them', gap, ', ')] : []
      );
    }
    if (closer) {
      const comma = write(`${a}, ${b}`, gap, ', ');
      const product = token.type === 'Identifier' || token.type === 'Imaginary';
      return error(
        `there is nothing between \`${a}\` and \`${b}\`; write \`${a} * ${b}\` to multiply them, or \`${a}, ${b}\` for two values`,
        'missing-operator',
        product ? [multiply, comma] : [comma]
      );
    }
    return error(
      `there is no operator between \`${a}\` and \`${b}\`; to multiply them write \`${a} * ${b}\``,
      'missing-operator',
      [multiply]
    );
  }

  // `{ k^2 | k in 1..3 }`, a set as mathematics writes it (ticket 2780).
  if (v === '|' && (closer === '}' || closer === ']')) {
    return error(
      '`|` is half of an absolute value; `:` goes before the names and what they run over, as in `{ k^2 : k in 1..3 }`',
      'foreign-sign',
      [replace('Write `:`', here, ':')]
    );
  }
  if (v === '|') {
    return error(
      'this `|` has no partner; an absolute value has one on each side, as in `|x|`; add the other, or delete this one',
      'unopened-bracket',
      [remove('|', here)]
    );
  }
  if (CLOSERS.has(v)) {
    if (closer) {
      return error(
        `the \`${open!.value}\` before this is closed by \`${closer}\`, not by \`${v}\``,
        'wrong-closer',
        [write(closer, here)]
      );
    }
    const opener = Object.keys(OPENERS).find(o => OPENERS[o] === v);
    return error(
      `this \`${v}\` closes nothing: no \`${opener}\` is open before it; delete it, or open one`,
      'unopened-bracket',
      [remove(v, here)]
    );
  }
  switch (v) {
    case ',':
      if (closer === '|') {
        return error(
          'an absolute value holds one value, as in `|x|`; delete the `,` and one of the two values',
          'loose-comma'
        );
      }
      return looseComma(previous, token, tokens);
    case ';':
      if (closer) {
        return error('values are separated by `,`, not by `;`', 'misplaced-semicolon', [
          write(',', here),
        ]);
      }
      return tokens.at(-1) === token
        ? error('a cell does not end with `;`; delete it', 'misplaced-semicolon', [remove(v, here)])
        : error(
            'a cell holds one expression; put what follows the `;` in a cell of its own',
            'misplaced-semicolon'
          );
    case ':': {
      const bare = closer ? undefined : bareClause(tokens, token);
      if (bare) return bare;
      if (tokens.length > 2 && tokens[1] === token && tokens[0].type === 'Identifier') {
        const value = tokens.length === 3 ? tokens[2].value : '…';
        return error(
          `a definition is written with \`:=\`, as in \`${tokens[0].value} := ${value}\``,
          'misplaced-colon',
          [replace('Write `:=`', here, ':=')]
        );
      }
      return error(
        '`:` does not divide; a ratio is written `x / 2`, and `:` belongs in a list or a set, as in `[k^2 : k in 1..5]`',
        'misplaced-colon'
      );
    }
    case ':=': {
      if (closer === '}') {
        return error(
          'a set defines names, as in `m := 2 * k`, and not functions; put the function in a cell of its own',
          'definition-inside'
        );
      }
      if (closer) return definitionInside(closer === ']' ? 'a list' : 'parentheses', here);
      // `i := 3`, `f(i) := 3`: a name but for `i`.
      const unit = tokens.find(t => t.type === 'Imaginary' && t.value === 'i');
      const names = tokens
        .slice(0, tokens.indexOf(token))
        .every(t => isValue(t) || ['(', ')', ','].includes(t.value));
      if (unit && names) return iTaken(range(unit));
      // `a := b := 2`.
      if (tokens.slice(0, tokens.indexOf(token)).some(t => t.value === ':=')) {
        return error(
          'a cell makes one definition; put the second one in a cell of its own and write its name here',
          'definition-inside'
        );
      }
      return error(
        'only a name goes on the left of `:=`, as in `a := 3` or `f(x) := x^2`; an equation is written with `=`',
        'definition-left-side'
      );
    }
    case '!':
      return misplacedNot(here);
    case 'in':
    case '∈':
      return misplacedIn(here);
    case 'return':
      return returnKeyword(here, here[1]);
  }
  return internal(`\`${v}\` after a value`, here);
}

/**
 * `y = sin(k * x) : k in 1..10`, a set's text without its braces (ticket
 * 2760): what follows `colon` names a variable and where it runs.
 */
function bareClause(tokens: readonly Token[], colon: Token): ParserError | undefined {
  const at = tokens.indexOf(colon);
  const isIn = (t: Token | undefined) => t?.value === 'in' || t?.value === '∈';
  // The name's token, or the last of `(u, v)`.
  let name = at + 1;
  if (tokens[name]?.value === '(')
    while (name < tokens.length && tokens[name].value !== ')') name++;
  const steps = isIn(tokens[name + 1]);
  const first = tokens.map(t => t.value).lastIndexOf(':=', at) + 1;
  if (first >= at) return undefined;
  const body = tokens.slice(first, at);
  const isBound = (t: Token) => t.value === '<=' || t.value === '<';
  const last = tokens.at(-1)!;
  const variable = steps
    ? tokens.slice(at + 1, name + 1)
    : tokens.slice(at + 1).filter((t, k, rest) => {
        const [before, after] = [rest[k - 1], rest[k + 1]];
        return t.type === 'Identifier' && before && after && isBound(before) && isBound(after);
      });
  if (variable.length === 0) return undefined;
  const clause = steps
    ? `${variable.map(t => t.value).join('')} in …`
    : `… <= ${variable[0].value} <= …`;
  // An equation over an interval, `y = x^2 : 0 <= x <= 1`, draws nothing in braces.
  const draws = steps || !body.some(t => t.value === '=' || t.value === '==' || isBound(t));
  if (!draws) return undefined;
  const ends = [body[0].range[0], last.range[1]] as const;
  return new ParserError(
    `\`: ${clause}\` goes in braces with what is before it, as in \`{ … : ${clause} }\`, or inside \`[ ]\` for a list`,
    range(colon),
    {
      code: 'misplaced-colon',
      fixes: [
        {
          title: 'Put it in braces',
          edits: [
            { range: [ends[0], ends[0]], text: '{ ' },
            { range: [ends[1], ends[1]], text: ' }' },
          ],
        },
      ],
    }
  );
}

/** `1, 2` outside brackets; `1,5`, where a decimal may be meant. */
function looseComma(
  previous: Token | undefined,
  token: Token,
  tokens: readonly Token[]
): ParserError {
  const here = range(token);
  const next = tokens[tokens.indexOf(token) + 1];
  const touching = previous?.range[1] === here[0] && next?.range[0] === here[1];
  if (touching && /^\d+$/.test(previous!.value) && /^\d+$/.test(next.value)) {
    const [a, b] = [previous!.value, next.value];
    return new ParserError(
      `a decimal is written with a point, \`${a}.${b}\`; two values go in brackets, \`(${a}, ${b})\``,
      here,
      { code: 'loose-comma', fixes: [write(`${a}.${b}`, here, '.')] }
    );
  }
  // What is put in brackets is the value alone; an equation has no list in it.
  const sign = tokens.findIndex(t => t.value === ':=');
  const start = tokens[sign + 1].range[0];
  const value = !tokens.some(t => t.value === '=');
  return new ParserError(
    'several values go in brackets: `(1, 2)` is a point and `[1, 2]` a list',
    here,
    {
      code: 'loose-comma',
      fixes: value
        ? [
            ['(', ')', 'Make it a point'],
            ['[', ']', 'Make it a list'],
          ].map(([o, c, title]) => ({
            title,
            edits: [
              { range: [start, start] as Range, text: o },
              { range: endOf(tokens), text: c },
            ],
          }))
        : [],
    }
  );
}

/** `n!`: the factorial is a function. */
export function misplacedNot(here: Range): ParserError {
  return new ParserError(
    'a factorial is written `factorial(n)`; `!` means "not" and goes before a condition, as in `!(x > 0)`',
    here,
    { code: 'misplaced-not' }
  );
}

function misplacedIn(here: Range): ParserError {
  return new ParserError(
    '`in` stands only inside a set, a list or a sum, as in `{ (k, k^2) : k in 1..5 }`',
    here,
    { code: 'misplaced-in' }
  );
}

/** Zero-width, at the end of the last token. */
function endOf(tokens: readonly Token[]): Range {
  const end = tokens.at(-1)?.range[1] ?? 0;
  return [end, end];
}

/** The text stops, with `open` still open and a value before the end. */
export function unclosed(open: Token): ParserError {
  const closer = OPENERS[open.value];
  return new ParserError(
    `this \`${open.value}\` is never closed; add the missing \`${closer}\``,
    range(open),
    { code: 'unclosed-bracket', atEnd: true }
  );
}

/** The text stops after `last`, where a value is needed. */
export function endsEarly(last: Token | undefined, at: Range): ParserError {
  return new ParserError(
    last
      ? `the expression ends after \`${last.value}\`; write a value there`
      : 'there is nothing here; write a value',
    at,
    { code: 'ends-early', atEnd: true }
  );
}

/** `token` stands where a value is needed, after `previous`. */
export function missingValue(previous: Token | undefined, token: Token): ParserError {
  const here = range(token);
  const v = token.value;
  if (v === 'return') return returnKeyword(here, here[1]);
  if (v === 'in' && !previous) return misplacedIn(here);
  const touching = previous !== undefined && previous.range[1] === token.range[0];
  if (touching) {
    const pair = previous.value + v;
    if (pair === '->') {
      return new ParserError(
        'a function is written with its name and `:=`, as in `f(x) := x^2`',
        [previous.range[0], here[1]],
        { code: 'foreign-sign' }
      );
    }
    const sign = { '===': '==', '!==': '!=', '=<': '<=', '=>': '>=' }[pair];
    if (sign) {
      const both: Range = [previous.range[0], here[1]];
      return new ParserError(`\`${pair}\` is written \`${sign}\``, both, {
        code: 'foreign-sign',
        fixes: [write(sign, both)],
      });
    }
  }
  if (previous?.value === '(' && v === ')') {
    return new ParserError(
      '`()` has nothing in it; a point is written `(1, 2)`',
      [previous.range[0], here[1]],
      { code: 'missing-value' }
    );
  }
  const error = (message: string) => new ParserError(message, here, { code: 'missing-value' });
  if (!previous)
    return error(`there is no value before \`${v}\`; write one, or delete the \`${v}\``);
  const between = `there is no value between \`${previous.value}\` and \`${v}\``;
  if (CLOSERS.has(v) && (previous.value === 'in' || previous.value === '∈')) {
    return error('nothing follows `in`; write what the name runs over, as in `t in 1..5`');
  }
  if (CLOSERS.has(v)) return error(`${between}; write one there`);
  if (previous.value in OPENERS) return error(`${between}; write one, or delete the \`${v}\``);
  return error(`${between}; write one, or delete one of the two`);
}

// ---- Particular mistakes ---------------------------------------------------

/** `next` is where what follows the word begins. */
export function returnKeyword(here: Range, next: number): ParserError {
  return new ParserError("a cell's value is its expression, written alone; delete `return`", here, {
    code: 'return-keyword',
    fixes: [remove('return', [here[0], next])],
  });
}

export function iTaken(here: Range): ParserError {
  return new ParserError('`i` is the imaginary unit; use another name here, such as `m`', here, {
    code: 'i-taken',
  });
}

/** `value` is where the right side of `@a = 3` starts, which was meant as a definition. */
export function systemName(name: string, here: Range, value?: number): ParserError {
  const bare = name.slice(1);
  return new ParserError(
    value === undefined
      ? `names that begin with \`@\` are the system's; name this one \`${bare}\``
      : `names that begin with \`@\` are the system's; to define your own write \`${bare} := …\``,
    here,
    {
      code: 'system-name',
      fixes: [
        value === undefined
          ? write(bare, here)
          : replace(`Define \`${bare}\``, [here[0], value], `${bare} := `),
      ],
    }
  );
}

export function nameTwice(name: string, here: Range): ParserError {
  return new ParserError(
    `two parameters are named \`${name}\`; give each a name of its own`,
    here,
    { code: 'name-twice' }
  );
}

/** A definition in a place that takes a value: a set, a placeholder, parentheses. */
export function definitionInside(where: string, here: Range): ParserError {
  return new ParserError(
    where === 'a set'
      ? 'braces make a set, which cannot hold a definition; put it in a cell of its own, and leave the rest here'
      : `${where} cannot hold a definition; put it in a cell of its own and write its name here`,
    here,
    { code: 'definition-inside' }
  );
}

/** Two comparisons that point different ways; the last two, written out. */
export function mixedComparison(
  a: string,
  first: string,
  b: string,
  second: string,
  c: string,
  here: Range
): ParserError {
  const apart = `${a} ${first} ${b} && ${b} ${second} ${c}`;
  return new ParserError(
    `\`${first}\` and \`${second}\` point different ways; write the two comparisons apart: \`${apart}\``,
    here,
    {
      code: 'mixed-comparison',
      fixes: [write(apart, [here[0], here[0]], `&& ${b} `)],
    }
  );
}

/** `p[0, 1]`: the `,` in an index. */
export function oneIndex(here: Range, next: number): ParserError {
  return new ParserError('each index goes in brackets of its own, as in `p[0][1]`', here, {
    code: 'one-index',
    fixes: [replace('Write two indexes', [here[0], next], '][')],
  });
}

/** `{ a, b : t in S }`: `inner` is what stands before the `:`. */
export function setOneElement(colon: Range, inner: Range): ParserError {
  return new ParserError(
    'one value goes before `:`; to make a point of these put them in parentheses, as in `{ (t, t^2) : 0 <= t <= 1 }`',
    colon,
    {
      code: 'set-one-element',
      fixes: [
        {
          title: 'Put them in parentheses',
          edits: [
            { range: [inner[0], inner[0]], text: '(' },
            { range: [inner[1], inner[1]], text: ')' },
          ],
        },
      ],
    }
  );
}

export function inNeedsName(here: Range): ParserError {
  return new ParserError(
    'a name goes before `in`, as in `k in 1..5`, or several in parentheses, as in `(u, v) in P`',
    here,
    { code: 'in-needs-name' }
  );
}

/** `{ t : t 0..1 }`: `next` is the token after the name. */
export function missingIn(name: string, next: Token): ParserError {
  const at = next.range[0];
  return new ParserError(
    `\`in\` is missing after \`${name}\`; write \`${name} in\` and then what \`${name}\` runs over`,
    range(next),
    { code: 'missing-in', fixes: [replace('Write `in` between them', [at, at], 'in ')] }
  );
}

/** `min(k^2, k in 1..5)`: `list` is the call with the list written out, where it is one. */
export function inOutsideSum(
  callee: string,
  name: string,
  list: string | undefined,
  here: Range,
  call: Range
): ParserError {
  return new ParserError(
    `only \`sum\` and \`prod\` read \`${name} in …\`; ` +
      (list ? `here write \`${list}\`` : `give \`${callee}\` a list, as in \`[k^2 : k in 1..5]\``),
    here,
    { code: 'in-outside-sum', fixes: list ? [write(list, call)] : [] }
  );
}

/** `sum(k in 1..5, k^2)`; `swapped` is the call in order, where its parts are known. */
export function sumForm(callee: string, swapped: string | undefined, call: Range): ParserError {
  return new ParserError(
    `\`${callee}\` takes its term first and the range second: \`${swapped ?? `${callee}(k^2, k in 1..5)`}\``,
    call,
    { code: 'sum-form', fixes: swapped ? [write(swapped, call)] : [] }
  );
}

export function emptyPlaceholder(here: Range): ParserError {
  return new ParserError(
    'this placeholder is empty; write an expression between its braces, as in `${a}`',
    here,
    { code: 'empty-placeholder' }
  );
}

export function unclosedPlaceholder(here: Range): ParserError {
  return new ParserError(
    'this `${` has no closing `}`; to show the characters themselves write `\\${`',
    here,
    { code: 'unclosed-placeholder', fixes: [write('\\${', [here[0], here[0]], '\\')] }
  );
}

/**
 * A range written beside other members of a list or set, `{1..2, 5..6}`
 * (D53 §2 as amended 2026-12-21, ticket 2732): a range spreads only when
 * it is the literal's one member. `join` says the rest.
 */
export function rangeAmongMembers(
  here: Range,
  set: boolean,
  open: Range,
  close: Range,
  pieces: readonly { range: Range; range_: boolean }[]
): ParserError {
  // A `]` that falls where the closer starts goes in the closer's edit,
  // so no two edits touch one place.
  const shut = set ? '))' : ')';
  const last = pieces.at(-1)!;
  const tight = !last.range_ && last.range[1] === close[0];
  const edits = [
    { range: open, text: set ? 'set(join(' : 'join(' },
    ...pieces.flatMap(p =>
      p.range_
        ? []
        : [
            { range: [p.range[0], p.range[0]] as Range, text: '[' },
            ...(p === last && tight
              ? []
              : [{ range: [p.range[1], p.range[1]] as Range, text: ']' }]),
          ]
    ),
    { range: close, text: tight ? `]${shut}` : shut },
  ];
  const example = set ? '`set(join(1..2, 5..6))`' : '`join(1..2, [5])`';
  return new ParserError(
    `a range is a ${set ? 'set' : 'list'}'s only member or none; to put ranges and members together, join them, as in ${example}`,
    here,
    { code: 'range-among-members', fixes: [{ title: 'Join them', edits }] }
  );
}
