/**
 * String literal escapes (ticket 0576): a backslash escapes the string's
 * own quote, a backslash and `$`; every other backslash is itself.
 */
import test from 'tape';
import { TokenizerError } from './error.js';
import { tokenize } from './tokenize.js';
import { parse } from './parse.js';
import { serialize } from './serialize.js';
import { quoteString, readStringLiteral } from './string-literal.js';
import { isValueNode, isExpressionStatementNode } from './ast.js';
import { isStringValue } from '../values/main.js';
import { createMath } from '../api/math.js';

/** The text a source string literal holds. */
function textOf(source: string): string {
  const ast = parse(tokenize(source));
  const node = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (!isValueNode(node) || !isStringValue(node.value)) throw new Error(`${source}: not a string`);
  return node.value.value;
}

test('string literal: what each escape reads as', t => {
  const table: [string, string][] = [
    [`'it\\'s'`, `it's`],
    [`"a \\"b\\""`, `a "b"`],
    [`'say "hi"'`, `say "hi"`],
    [`"it's"`, `it's`],
    [`'a\\\\'`, `a\\`],
    [`'\\\\'`, `\\`],
    [`'\\$5'`, `$5`],
    [`'$5'`, `$5`],
    [`'\\alpha + \\frac{1}{2}'`, `\\alpha + \\frac{1}{2}`],
    [`'a \\\\\\\\ b'`, `a \\\\ b`],
    // Only the string's own quote is escaped: `\"` in single quotes is itself.
    [`'\\"'`, `\\"`],
    [`''`, ``],
  ];
  for (const [source, text] of table) {
    t.equal(textOf(source), text, `${source} holds ${JSON.stringify(text)}`);
    t.equal(readStringLiteral(source), text, `${source}: readStringLiteral`);
  }
  t.end();
});

test('string literal: a string ends only at its own quote', t => {
  t.deepEqual(
    tokenize(`text('say "hi"', 0)`).map(k => k.type),
    ['Identifier', 'Punctuator', 'String', 'Punctuator', 'Numeric', 'Punctuator'],
    'one String token'
  );
  t.throws(() => tokenize(`'a\\'`), TokenizerError, `'a\\' is unterminated: its quote is escaped`);
  t.throws(() => tokenize(`'abc`), TokenizerError, 'an unclosed string is a tokenizer error');
  t.throws(() => tokenize("'a\nb'"), /line break/, 'a string stays on one line (ticket 2869)');
  t.equal(tokenize("f('a',\n  'b')").length, 6, 'a line break between strings is a space');
  t.end();
});

test('string literal: serialize round-trips every string', t => {
  // Every string of up to four characters over the ones that matter.
  const alphabet = ['a', "'", '"', '\\', '$', '{', '}'];
  let strings = [''];
  const all: string[] = [''];
  for (let n = 1; n <= 4; n++) {
    strings = strings.flatMap(s => alphabet.map(c => s + c));
    all.push(...strings);
  }
  let failures = 0;
  for (const text of all) {
    const quoted = quoteString(text);
    let back: string | undefined;
    try {
      back = textOf(quoted);
    } catch {
      back = undefined;
    }
    if (back !== text) {
      failures++;
      if (failures < 10) t.fail(`${JSON.stringify(text)} → ${quoted} → ${JSON.stringify(back)}`);
    }
  }
  t.equal(failures, 0, `${all.length} strings read back as themselves`);
  t.equal(serialize(parse(tokenize(`'it\\'s'`))), `"it's"`, 'no escape when none is needed');
  t.equal(serialize(parse(tokenize(`'say "hi"'`))), `'say "hi"'`, 'single quotes around "');
  t.equal(serialize(parse(tokenize(`'a\\\\'`))), `"a\\\\"`, 'a trailing backslash is doubled');
  t.equal(serialize(parse(tokenize(`'\\alpha'`))), `"\\alpha"`, 'a TeX backslash is kept as is');
  t.end();
});

test('string literal: the reproduction (latex)', t => {
  const m = createMath();
  // Printed as source in double quotes (ticket 2081): `"`, and a backslash
  // that would read as an escape, are escaped.
  t.equal(m.latex("text('it\\'s', 0)"), '\\operatorname{text}(\\texttt{"it\'s"}, 0)', "it's");
  t.equal(
    m.latex("text('a\\\\', 0)"),
    '\\operatorname{text}(\\texttt{"a\\textbackslash{}\\textbackslash{}"}, 0)',
    'a string ending in a backslash'
  );
  t.equal(
    m.latex(`text('a"b', 0)`),
    '\\operatorname{text}(\\texttt{"a\\textbackslash{}"b"}, 0)',
    'a double quote in a single-quoted string'
  );
  t.end();
});
