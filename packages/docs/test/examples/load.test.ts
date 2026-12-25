import test from 'tape';
import { ExampleFormatError, loadExample, slugFromFile } from '../../src/examples/load.js';
import { corpusFiles } from '../corpus-files.js';

const FENCE = '```';

/** Build a file from frontmatter lines and body lines. */
function file(front: string[], body: string[]): string {
  return ['---', ...front, '---', ...body].join('\n');
}

const GOOD = file(
  ['title: Sine wave', 'tags: [explicit, "2d"]', 'order: 10'],
  [
    '',
    'Intro prose.',
    '',
    `${FENCE}json`,
    '{ "cells": ["y = sin(x)"] }',
    FENCE,
    '',
    'Closing prose.',
    '',
  ]
);

function throwsFormat(
  t: test.Test,
  fn: () => unknown,
  check: { file: string; line?: number; reason: RegExp },
  msg: string
): void {
  try {
    fn();
    t.fail(`${msg}: did not throw`);
  } catch (e) {
    t.ok(e instanceof ExampleFormatError, `${msg}: throws ExampleFormatError`);
    const err = e as ExampleFormatError;
    t.equal(err.file, check.file, `${msg}: names the file`);
    t.ok(err.message.startsWith(check.file), `${msg}: message starts with the file`);
    if (check.line !== undefined) t.equal(err.line, check.line, `${msg}: line ${check.line}`);
    t.match(err.reason, check.reason, `${msg}: reason`);
  }
}

test('loadExample: a good file', t => {
  const ex = loadExample('examples/sine-wave.md', GOOD);
  t.equal(ex.slug, 'sine-wave');
  t.deepEqual(ex.meta, { title: 'Sine wave', tags: ['explicit', '2d'], order: 10 });
  t.deepEqual(ex.definition, { cells: ['y = sin(x)'] });
  t.equal(
    ex.prose,
    'Intro prose.\n\nClosing prose.',
    'prose is markdown with the json block removed'
  );
  t.notOk(ex.prose.includes(FENCE), 'no fence left in the prose');
  t.end();
});

test('loadExample: prose: false, the gallery format (ticket 1421)', t => {
  // GOOD has prose before and after the block: line 7 is its first.
  throwsFormat(
    t,
    () => loadExample('examples/x.md', GOOD.replace('title:', '# title:'), { prose: false }),
    { file: 'examples/x.md', line: 7, reason: /prose outside the definition.*note cells/ },
    'prose before the block'
  );
  const after = file(['tags: [a]'], ['', `${FENCE}json`, '{ "cells": [] }', FENCE, '', 'After.']);
  throwsFormat(
    t,
    () => loadExample('examples/x.md', after, { prose: false }),
    { file: 'examples/x.md', line: 9, reason: /prose outside the definition/ },
    'prose after the block'
  );
  const notes = file(
    ['tags: [a]'],
    [
      '',
      `${FENCE}json`,
      '{ "cells": [{ "text": "Prose, as a note." }, { "value": "y = x" }] }',
      FENCE,
      '',
    ]
  );
  const ex = loadExample('examples/x.md', notes, { prose: false });
  t.equal(ex.prose, '', 'no prose');
  t.deepEqual(
    (ex.definition as { cells: unknown[] }).cells[0],
    { text: 'Prose, as a note.' },
    'the note is a cell'
  );
  t.end();
});

test('loadExample: definitionText is the json block as written (ticket 0100)', t => {
  const body = ['{', '  "view": { "x-range": [-6.5, 6.5] },', '  "cells": []', '}'];
  const text = file(['title: Layout'], ['', `${FENCE}json`, ...body, FENCE, '']);
  const ex = loadExample('layout.md', text);
  t.equal(ex.definitionText, body.join('\n'), 'text kept verbatim, fences excluded');
  t.deepEqual(JSON.parse(ex.definitionText), ex.definition, 'text parses to the definition');
  const crlf = loadExample('layout.md', text.replace(/\n/g, '\r\n'));
  t.equal(crlf.definitionText, body.join('\n'), 'CRLF normalized to \\n');
  t.end();
});

test('2847: a list wrapped over indented lines, as Prettier leaves a long one', t => {
  const body = [`${FENCE}json`, '{ "cells": [] }', FENCE];
  const meta = (...tags: string[]) => loadExample('x.md', file(['title: T', ...tags], body)).meta;
  const want = { title: 'T', tags: ['a', 'b-c'], order: 3 };
  t.deepEqual(meta('tags:', '  [a, b-c]', 'order: 3'), want, 'on the next line');
  t.deepEqual(meta('tags:', '  [', '    a,', '    b-c,', '  ]', 'order: 3'), want, 'one to a line');
  t.deepEqual(meta('tags: [a,', '  b-c]', 'order: 3'), want, 'begun beside its key');
  t.throws(() => meta('tags: [a, b-c', 'order: 3'), /`tags` must be a list/, 'never closed');
  t.end();
});

test('loadExample: CRLF, block-list tags, no order, other fences kept in prose', t => {
  const text = file(
    ["title: 'Quoted title'", 'tags:', '  - a', '  - b'],
    ['', `${FENCE}python`, 'x = 1', FENCE, '', `${FENCE}json`, '[1, 2]', FENCE]
  ).replace(/\n/g, '\r\n');
  const ex = loadExample('x.md', text);
  t.deepEqual(ex.meta, { title: 'Quoted title', tags: ['a', 'b'] });
  t.notOk('order' in ex.meta, 'order absent when not given');
  t.deepEqual(ex.definition, [1, 2]);
  t.equal(ex.prose, `${FENCE}python\nx = 1\n${FENCE}`, 'a non-js, non-json fence stays prose');
  t.end();
});

test('loadExample: a json fence nested in another fence is not counted', t => {
  const text = file(
    ['title: Nested'],
    [
      '````markdown',
      `${FENCE}json`,
      '{ "not": "this one" }',
      FENCE,
      '````',
      '',
      `${FENCE}json`,
      '{"a": 1}',
      FENCE,
    ]
  );
  const ex = loadExample('nested.md', text);
  t.deepEqual(ex.definition, { a: 1 });
  t.ok(ex.prose.includes('"not": "this one"'), 'nested snippet stays in the prose');
  t.end();
});

test('loadExample: zero json blocks is an error naming the file', t => {
  throwsFormat(
    t,
    () => loadExample('examples/none.md', file(['title: T'], ['Just prose.'])),
    {
      file: 'examples/none.md',
      reason: /no ```json block/,
    },
    'zero blocks'
  );
  t.end();
});

test('loadExample: more than one json block is an error naming the file', t => {
  const text = file(['title: T'], [`${FENCE}json`, '{}', FENCE, '', `${FENCE}json`, '{}', FENCE]);
  throwsFormat(
    t,
    () => loadExample('examples/two.md', text),
    {
      file: 'examples/two.md',
      line: 8,
      reason: /2 `json` blocks \(at lines 4, 8\)/,
    },
    'two blocks'
  );
  t.end();
});

test('loadExample: invalid JSON reports the line within the file', t => {
  // File lines: 1 ---, 2 title, 3 ---, 4 blank, 5 ```json, 6 {, 7 "a": 1,, 8 b: 2 (bad), 9 }, 10 ```
  const text = file(['title: T'], ['', `${FENCE}json`, '{', '  "a": 1,', '  b: 2', '}', FENCE]);
  throwsFormat(
    t,
    () => loadExample('examples/bad.md', text),
    {
      file: 'examples/bad.md',
      line: 8,
      reason: /^invalid JSON/,
    },
    'invalid JSON'
  );
  t.match(
    (() => {
      try {
        loadExample('examples/bad.md', text);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })(),
    /^examples\/bad\.md:8: invalid JSON/,
    'message is file:line: prefixed'
  );
  t.end();
});

test('loadExample: invalid JSON on the first line of the block', t => {
  const text = file(['title: T'], [`${FENCE}json`, '{ oops }', FENCE]);
  throwsFormat(
    t,
    () => loadExample('f.md', text),
    { file: 'f.md', line: 5, reason: /^invalid JSON/ },
    'first line'
  );
  t.end();
});

test('loadExample: missing title is an error', t => {
  const body = [`${FENCE}json`, '{}', FENCE];
  throwsFormat(
    t,
    () => loadExample('a.md', file(['tags: [x]'], body)),
    {
      file: 'a.md',
      reason: /missing a non-empty `title`/,
    },
    'no title key'
  );
  throwsFormat(
    t,
    () => loadExample('b.md', file(['title: ""'], body)),
    {
      file: 'b.md',
      line: 2,
      reason: /missing a non-empty `title`/,
    },
    'empty title'
  );
  throwsFormat(
    t,
    () => loadExample('c.md', body.join('\n')),
    {
      file: 'c.md',
      line: 1,
      reason: /missing frontmatter/,
    },
    'no frontmatter at all'
  );
  t.end();
});

test('loadExample: other frontmatter errors', t => {
  const body = [`${FENCE}json`, '{}', FENCE];
  throwsFormat(
    t,
    () => loadExample('typo.md', file(['tittle: T'], body)),
    {
      file: 'typo.md',
      line: 2,
      reason: /unknown frontmatter key `tittle`/,
    },
    'unknown key'
  );
  throwsFormat(
    t,
    () => loadExample('order.md', file(['title: T', 'order: soon'], body)),
    {
      file: 'order.md',
      line: 3,
      reason: /`order` must be a number/,
    },
    'bad order'
  );
  throwsFormat(
    t,
    () => loadExample('tags.md', file(['title: T', 'tags: a, b'], body)),
    {
      file: 'tags.md',
      line: 3,
      reason: /`tags` must be a list/,
    },
    'bad tags'
  );
  throwsFormat(
    t,
    () => loadExample('open.md', ['---', 'title: T', ...body].join('\n')),
    {
      file: 'open.md',
      reason: /not closed/,
    },
    'unclosed frontmatter'
  );
  throwsFormat(
    t,
    () => loadExample('unclosed.md', file(['title: T'], [`${FENCE}json`, '{}'])),
    {
      file: 'unclosed.md',
      line: 4,
      reason: /never closed/,
    },
    'unclosed json block'
  );
  t.end();
});

test('slugFromFile', t => {
  t.equal(slugFromFile('examples/sine-wave.md'), 'sine-wave');
  t.equal(slugFromFile('C:\\x\\y\\z.md'), 'z');
  t.equal(slugFromFile('/@fs/abs/path/a-b.md'), 'a-b');
  t.end();
});

test('every entry of the corpus (examples, guide figures and fixtures) loads', t => {
  const files = corpusFiles();
  t.ok(files.length > 0, 'at least one example');
  for (const { label, load } of files) {
    const ex = load();
    t.ok(ex.meta.title, `${label}: loads with title "${ex.meta.title}"`);
  }
  t.end();
});

test('loadExample: expectError frontmatter', t => {
  const body = ['', `${FENCE}json`, '{ "cells": [] }', FENCE];
  t.equal(
    loadExample('e.md', file(['title: T', 'expectError: true'], body)).meta.expectError,
    true,
    'expectError: true'
  );
  t.notOk(
    'expectError' in loadExample('e.md', file(['title: T', 'expectError: false'], body)).meta,
    'expectError: false leaves it absent'
  );
  t.notOk('expectError' in loadExample('e.md', GOOD).meta, 'absent by default');
  throwsFormat(
    t,
    () => loadExample('e.md', file(['title: T', 'expectError: yes'], body)),
    { file: 'e.md', line: 3, reason: /`expectError` must be `true` or `false`/ },
    'bad expectError'
  );
  t.end();
});

// --- the js block (ticket 0069) -------------------------------------------

const withScript = (js: string[], after: string[] = []): string =>
  file(
    ['title: Scripted'],
    [
      '',
      'Intro.',
      '',
      `${FENCE}json`,
      '{ "cells": [] }',
      FENCE,
      '',
      `${FENCE}js`,
      ...js,
      FENCE,
      ...after,
    ]
  );

test('loadExample: a js block is optional and parsed apart from the prose', t => {
  t.equal(loadExample('a.md', GOOD).script, undefined, 'no js block, no script');
  const ex = loadExample(
    'a.md',
    withScript(
      ["import { ZOrder, View as V } from 'versiera';", '', 'plot.attachLayer({});'],
      ['', 'After.']
    )
  );
  t.deepEqual(ex.script?.imports, [
    ['ZOrder', 'ZOrder'],
    ['View', 'V'],
  ]);
  t.equal(ex.script?.body.trim(), 'plot.attachLayer({});');
  t.equal(ex.script?.line, 12, 'line of the block content');
  t.equal(ex.prose, 'Intro.\n\nAfter.', 'both blocks are cut from the prose');
  t.end();
});

test('loadExample: js block errors', t => {
  throwsFormat(
    t,
    () => loadExample('a.md', withScript(["import { x } from 'other';"])),
    { file: 'a.md', line: 12, reason: /only import from `versiera`/ },
    'foreign module'
  );
  throwsFormat(
    t,
    () => loadExample('a.md', withScript(["import * as p from 'versiera';"])),
    { file: 'a.md', line: 12, reason: /named imports/ },
    'namespace import'
  );
  throwsFormat(
    t,
    () => loadExample('a.md', withScript(['f();', "import { ZOrder } from 'versiera';"])),
    { file: 'a.md', line: 13, reason: /imports must come first/ },
    'late import'
  );
  throwsFormat(
    t,
    () => loadExample('a.md', withScript(['f();']) + `\n${FENCE}js\ng();\n${FENCE}\n`),
    { file: 'a.md', reason: /2 `js` blocks.*at most one/ },
    'two js blocks'
  );
  t.end();
});

test('loadExample: a gallery example takes its title from its first note', t => {
  const load = (cells: unknown[], head: string[] = ['tags: [a]']) =>
    loadExample(
      'examples/sine-wave.md',
      file(head, [`${FENCE}json`, JSON.stringify({ cells }), FENCE]),
      { prose: false }
    ).meta.title;
  const y = { value: 'y = x' };
  t.equal(load([y, { text: 'Hi.\n\n## The `sn` function ##\n\nMore.' }]), 'The sn function');
  t.equal(load([{ folder: 'F', cells: [{ text: '# In a folder' }] }]), 'In a folder');
  t.equal(load([{ text: 'None' }, { text: '# Later' }]), 'Sine wave', 'the slug without one');
  t.equal(load([{ text: '```\n# a comment\n```' }]), 'Sine wave', 'not a line of code');
  throwsFormat(
    t,
    () => load([y], ['title: T']),
    { file: 'examples/sine-wave.md', line: 2, reason: /no `title`.*first note/ },
    'a `title` key'
  );
  t.end();
});
