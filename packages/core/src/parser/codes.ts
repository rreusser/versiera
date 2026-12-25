/**
 * The mistakes the parser reports (ticket 1452; `docs/messages.md`): one
 * row per code, its title in a reader's words and the section of the
 * language reference that states the rule. `analysis/codes.ts` adds the
 * other phases' rows; `packages/docs/messages/parse.json` has a case of
 * each.
 */

/** Where a rule is explained: a reference page and a section's id. Never a URL. */
export interface DocsSection {
  page: 'language' | 'functions' | 'definition';
  id: string;
}

export interface CodeRow {
  phase: 'schema' | 'parse' | 'resolve' | 'type' | 'plan' | 'codegen' | 'gpu';
  /** The mistake, as a noun phrase a reader knows. */
  title: string;
  docs?: DocsSection;
}

const at = (id: string): DocsSection => ({ page: 'language', id });

/**
 * How many levels deep an expression may nest (ticket 2604): brackets in
 * brackets, or operations in operations. Every pass after the parser
 * recurses over an expression, and the call stack holds this many levels
 * of the costliest with room to spare.
 */
export const NESTING_MAX = 500;

/** What is said of one nested deeper: the parser's error and the row of `LIMITS`. */
export const NESTING_LIMIT = {
  short: 'an expression nested this deep',
  instead: 'give an inner part a cell of its own, and read it by name',
} as const;

export const PARSE_CODES = {
  'unknown-character': {
    phase: 'parse',
    title: 'a character expressions do not use',
    docs: at('operators'),
  },
  'greek-letter': {
    phase: 'parse',
    title: 'a Greek letter written as itself',
    docs: at('names'),
  },
  'part-with-dot': {
    phase: 'parse',
    title: 'a `.` after a name, as in `p.x`',
    docs: at('tuples'),
  },
  'unquoted-color': {
    phase: 'parse',
    title: 'a hex color written without quotes',
    docs: at('color'),
  },
  'choice-form': {
    phase: 'parse',
    title: 'a choice written as in another language',
    docs: at('conditionals'),
  },
  'unclosed-string': {
    phase: 'parse',
    title: 'a string with no closing quote',
    docs: at('literals'),
  },
  'string-line-break': {
    phase: 'parse',
    title: 'a line break in a string',
    docs: at('literals'),
  },
  'empty-placeholder': {
    phase: 'parse',
    title: 'a placeholder in a string with nothing in it',
    docs: at('literals'),
  },
  'unclosed-placeholder': {
    phase: 'parse',
    title: 'a placeholder in a string with no closing brace',
    docs: at('literals'),
  },
  'missing-value': {
    phase: 'parse',
    title: 'a place with no value in it',
    docs: at('operators'),
  },
  'ends-early': {
    phase: 'parse',
    title: 'an expression that stops where a value is needed',
    docs: at('operators'),
  },
  'missing-operator': {
    phase: 'parse',
    title: 'two values side by side with no operator',
    docs: at('operators'),
  },
  'call-without-parentheses': {
    phase: 'parse',
    title: 'a function whose argument is not in parentheses',
    docs: at('calls'),
  },
  'foreign-sign': {
    phase: 'parse',
    title: 'a sign or a word from another language',
    docs: at('operators'),
  },
  'mixed-comparison': {
    phase: 'parse',
    title: 'a chain of comparisons that turns around',
    docs: at('operators'),
  },
  'misplaced-not': {
    phase: 'parse',
    title: 'a `!` after a value',
    docs: at('operators'),
  },
  'unclosed-bracket': {
    phase: 'parse',
    title: 'a bracket that is never closed',
    docs: at('operators'),
  },
  'unopened-bracket': {
    phase: 'parse',
    title: 'a closing bracket with nothing open',
    docs: at('operators'),
  },
  'wrong-closer': {
    phase: 'parse',
    title: 'a bracket closed by another kind',
    docs: at('operators'),
  },
  'loose-comma': {
    phase: 'parse',
    title: 'values with commas and no brackets around them',
    docs: at('tuples'),
  },
  'misplaced-colon': {
    phase: 'parse',
    title: 'a `:` outside a set or a list',
    docs: at('lists'),
  },
  'misplaced-semicolon': {
    phase: 'parse',
    title: 'a `;` in an expression',
    docs: at('statements'),
  },
  'one-index': {
    phase: 'parse',
    title: 'an index of several values',
    docs: at('tuples'),
  },
  'definition-left-side': {
    phase: 'parse',
    title: 'a `:=` after something other than a name',
    docs: at('statements'),
  },
  'definition-inside': {
    phase: 'parse',
    title: 'a definition inside an expression',
    docs: at('statements'),
  },
  'return-keyword': {
    phase: 'parse',
    title: 'a cell that says `return`',
    docs: at('statements'),
  },
  'i-taken': {
    phase: 'parse',
    title: '`i` used as a name',
    docs: at('names'),
  },
  'system-name': {
    phase: 'parse',
    title: 'a definition of an `@` name',
    docs: at('host'),
  },
  'name-twice': {
    phase: 'parse',
    title: 'one name for two parameters',
    docs: at('statements'),
  },
  'set-one-element': {
    phase: 'parse',
    title: 'several values before the `:` of a set or a list',
    docs: at('lists'),
  },
  'range-among-members': {
    phase: 'parse',
    title: 'a range beside other members of a list or a set',
    docs: at('ranges'),
  },
  'in-needs-name': {
    phase: 'parse',
    title: 'something other than a name before `in`',
    docs: at('lists'),
  },
  'missing-in': {
    phase: 'parse',
    title: 'a name and what it runs over, without `in`',
    docs: at('lists'),
  },
  'misplaced-in': {
    phase: 'parse',
    title: 'an `in` outside a set, a list or a sum',
    docs: at('lists'),
  },
  'in-outside-sum': {
    phase: 'parse',
    title: 'a `k in …` given to a function that is not `sum` or `prod`',
    docs: at('sums'),
  },
  'sum-form': {
    phase: 'parse',
    title: 'a sum whose parts are not in order',
    docs: at('sums'),
  },
  'internal-error': {
    phase: 'parse',
    title: 'a bug in Versiera, not in the plot',
  },
} as const satisfies Record<string, CodeRow>;

export type ParseCode = keyof typeof PARSE_CODES;
