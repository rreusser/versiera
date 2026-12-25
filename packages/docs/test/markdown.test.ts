/**
 * Ticket 0311: `$…$` and `$$…$$` in the docs' markdown, and every
 * formula the examples and guides contain parses with KaTeX, strictly,
 * so a typo shows here rather than as red text on the page.
 */
import test from 'tape';
import katex from 'katex';
import {
  isSafeUrl,
  mathIn,
  renderInline,
  renderMarkdown,
  renderNoteMarkdown,
  siteLink,
  strayDollarsIn,
} from '../src/markdown.js';
import { DOC_ICONS } from '@versiera/editor';
import { flattenCells } from '@versiera/plot/internals';
import { corpusFiles, guidePageFiles } from './corpus-files.js';

test('markdown: inline and display math become placeholders', t => {
  t.equal(
    renderInline('a $x^2$ b'),
    'a <span class="math math-inline" data-tex="x^2">x^2</span> b',
    'inline'
  );
  t.equal(
    renderMarkdown('$$\n\\frac{a}{b}\n$$\n').trim(),
    '<div class="math math-display" data-tex="\\frac{a}{b}">\\frac{a}{b}</div>',
    'a display block'
  );
  t.match(renderInline('so $$x < 1$$ holds'), /math-display" data-tex="x &lt; 1"/, 'escaped');
  t.end();
});

test('markdown: what is not math', t => {
  for (const text of [
    'costs $5 and $6',
    'a `$x$` code span',
    'a $ x$ with a space after the opening',
    'an escaped \\$x\\$',
  ]) {
    t.deepEqual(mathIn(text), [], JSON.stringify(text));
  }
  t.deepEqual(mathIn('```\n$x$\n```'), [], 'a code block');
  t.deepEqual(
    mathIn('$a$, $b$ and $$c$$'),
    [
      { tex: 'a', display: false },
      { tex: 'b', display: false },
      { tex: 'c', display: true },
    ],
    'several on a line'
  );
  t.end();
});

test('markdown: an editor icon in the prose (ticket 2758)', t => {
  for (const [name, svg] of Object.entries(DOC_ICONS)) {
    t.equal(
      renderInline(`click :icon-${name}: now`),
      `click <span class="doc-icon">${svg}</span> now`,
      name
    );
  }
  t.equal(renderInline('an :icon-nope: here'), 'an :icon-nope: here', 'an unknown name is text');
  t.notOk(/<svg/.test(renderInline('`:icon-style:`')), 'not in a code span');
  t.notOk(/<svg/.test(renderNoteMarkdown('a :icon-style: b')), 'not in a note');
  t.end();
});

test('markdown: a formula may cross a line break, not a paragraph (ticket 1913)', t => {
  t.equal(
    renderMarkdown('a $x =\ny$ b').trim(),
    '<p>a <span class="math math-inline" data-tex="x = y">x = y</span> b</p>',
    'the reproduction: the break reads as a space'
  );
  t.deepEqual(
    mathIn('so $0,\n  -1, -2$ and $a$'),
    [
      { tex: '0, -1, -2', display: false },
      { tex: 'a', display: false },
    ],
    'indentation around the break is one space'
  );
  t.deepEqual(
    mathIn('in a list:\n\n- the item $x +\n  y$ wraps'),
    [{ tex: 'x + y', display: false }],
    'inside a list item'
  );
  for (const text of [
    'a $x\n\ny$ b',
    'a $x\n   \ny$ b',
    'costs $5\nand $6',
    'costs $5 and\n$6 more',
    'a $x\n$ b',
    'a `$x\ny$` code span',
  ]) {
    t.deepEqual(mathIn(text), [], JSON.stringify(text));
  }
  t.end();
});

test('markdown: the stray-dollar check (ticket 1913)', t => {
  for (const text of ['a $x', 'a $x\n\ny$ b', 'costs $5']) {
    t.ok(strayDollarsIn(text).length > 0, `flags ${JSON.stringify(text)}`);
  }
  for (const text of [
    'a $x$ b',
    'a $x\ny$ b',
    'costs \\$5',
    'a `$x` b',
    '```\n$x\n```',
    '- $a$\n- b',
  ]) {
    t.deepEqual(strayDollarsIn(text), [], `passes ${JSON.stringify(text)}`);
  }
  t.end();
});

const sources: { name: string; text: string }[] = [
  ...corpusFiles().flatMap(({ home, label, load }) => {
    const ex = load();
    // Note cells render as markdown in the cell editor (ticket 0376).
    const cells = flattenCells(
      (ex.definition as { cells?: { id: string; text?: unknown }[] }).cells ?? []
    );
    const notes = cells
      .filter(c => typeof c.text === 'string')
      .map(c => ({ name: `${label} note ${c.id}`, text: c.text as string }));
    // A figure's prose is one paragraph of its page; the page's own
    // entry (below) checks all of it.
    return home === 'guide' ? notes : [{ name: label, text: ex.prose }, ...notes];
  }),
  // Each guide page's prose, once (ticket 0833).
  ...guidePageFiles().flatMap(({ label, page }) =>
    page.parts.flatMap(p => (p.kind === 'prose' ? [{ name: label, text: p.markdown }] : []))
  ),
];

test('markdown: every formula in the examples and guides parses with KaTeX', t => {
  let count = 0;
  for (const { name, text } of sources) {
    for (const { tex, display } of mathIn(text)) {
      count++;
      try {
        katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'error' });
      } catch (e) {
        t.fail(`${name}: ${tex}: ${(e as Error).message}`);
      }
    }
  }
  t.ok(count > 50, `${count} formulas checked`);
  t.end();
});

test('markdown: no `$` in the examples and guides is left as text (ticket 1913)', t => {
  // A `$` outside math and code is half of a formula that did not pair
  // (it shows as TeX source, unseen by the KaTeX check above). Write a
  // literal dollar as `\$`.
  for (const { name, text } of sources) {
    for (const run of strayDollarsIn(text)) t.fail(`${name}: unpaired $ in ${JSON.stringify(run)}`);
  }
  t.pass(`${sources.length} texts checked`);
  t.end();
});

/**
 * The `/examples/<slug>` links in `text` that do not lead to reading
 * material: a slug no home has, or a fixture's (D23 A2 G1, G6; ticket
 * 0880). A fixture still opens at its URL, but says "not in the
 * gallery", so prose explains the behavior instead of linking it.
 */
function badExampleLinks(text: string, homes: ReadonlyMap<string, string>): string[] {
  const bad: string[] = [];
  for (const m of text.matchAll(/\]\(\/examples\/([^)\s"'`#?]+)/g)) {
    const slug = decodeURIComponent(m[1]);
    const home = homes.get(slug);
    if (home === undefined) bad.push(`${slug} (no such example)`);
    else if (home === 'fixtures') bad.push(`${slug} (a fixture)`);
  }
  return bad;
}

test('markdown: a link to a page of the site gets the base path (ticket 2513)', t => {
  t.equal(siteLink('/guide/view?s=x'), '/guide/view?s=x');
  t.equal(siteLink('#/guide/view'), '/guide/view', 'an old hash link');
  t.equal(siteLink('//cdn.example.com/a'), '//cdn.example.com/a', 'a protocol-relative URL');
  t.equal(siteLink('https://example.com'), 'https://example.com');
  t.equal(siteLink('#lang-ranges'), '#lang-ranges', 'a plain fragment');
  t.end();
});

test('markdown: reading material links no fixture (ticket 0880)', t => {
  const corpus = corpusFiles();
  const homes = new Map(corpus.map(f => [f.slug, f.home as string]));
  const fixture = corpus.find(f => f.home === 'fixtures');
  t.ok(fixture, 'the corpus has fixtures');
  t.deepEqual(
    badExampleLinks(`see [it](/examples/${fixture!.slug}) and [x](/examples/no-such)`, homes),
    [`${fixture!.slug} (a fixture)`, 'no-such (no such example)'],
    'the check flags a fixture link and an unknown slug'
  );
  t.deepEqual(badExampleLinks('[beats](/examples/beats)', homes), [], 'a gallery link is fine');

  const reading = [
    ...corpus.flatMap(({ home, label, load }) => {
      if (home === 'fixtures') return [];
      const ex = load();
      const cells = flattenCells((ex.definition as { cells?: { text?: unknown }[] }).cells ?? []);
      const notes = cells.filter(c => typeof c.text === 'string').map(c => c.text as string);
      return [{ name: label, text: [ex.prose, ...notes].join('\n\n') }];
    }),
    ...guidePageFiles().map(({ label, page }) => ({
      name: label,
      text: page.parts.map(p => (p.kind === 'prose' ? p.markdown : '')).join('\n\n'),
    })),
  ];
  let links = 0;
  for (const { name, text } of reading) {
    links += [...text.matchAll(/\]\(\/examples\//g)].length;
    const bad = badExampleLinks(text, homes);
    if (bad.length > 0) t.fail(`${name} links ${bad.join(', ')}`);
  }
  t.ok(links > 5, `${links} example links checked in ${reading.length} texts`);
  t.end();
});

test('markdown: a note shows raw HTML as text and keeps no script URL (ticket 0381)', t => {
  // A live element or handler: a real tag (`<`, not `&lt;`) that is
  // dangerous, carries an `on…=` attribute, or points at a script URL.
  const live = (html: string) =>
    /<(img|script|svg|iframe|object|embed)\b/i.test(html) ||
    /<[a-z][^>]*\son\w+\s*=/i.test(html) ||
    /(href|src)="\s*(javascript|data|vbscript):/i.test(html);
  const cases: [string, string][] = [
    ['the reproduction', 'hi <img src=x onerror="window.__xss=1">'],
    ['a script block', '<script>alert(1)</script>'],
    ['inline svg', 'a <svg onload=alert(1)> b'],
    ['a javascript link', '[a](javascript:alert(1))'],
    ['mixed case', '[a](JaVaScRiPt:alert(1))'],
    ['padded', '[a](<  javascript:alert(1)>)'],
    ['entity-encoded', '[a](&#106;avascript:alert(1))'],
    ['a vbscript link', '[a](vbscript:msgbox)'],
    ['a data image', '![x](data:text/html;base64,PHNjcmlwdD4=)'],
    ['an autolink', '<javascript:alert(1)>'],
    ['a reference link', '[a][r]\n\n[r]: javascript:alert(1)'],
  ];
  // The site's prose renderer keeps raw HTML: the check must see it.
  t.ok(live(renderMarkdown(cases[0][1])), 'the check catches the unescaped tag');
  t.ok(live(renderMarkdown(cases[3][1])), 'the check catches a javascript: link');
  for (const [name, text] of cases) {
    const html = renderNoteMarkdown(text);
    t.notOk(live(html), `${name}: ${JSON.stringify(html.trim())}`);
  }
  t.match(
    renderNoteMarkdown('hi <img src=x onerror="window.__xss=1">'),
    /hi &lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;/,
    'the tag shows as text'
  );
  t.equal(renderNoteMarkdown('[a](javascript:alert(1))').trim(), '<p>a</p>', 'the link text stays');
  t.end();
});

test('markdown: a note keeps markdown, math and safe links (ticket 0381)', t => {
  const html = renderNoteMarkdown(
    '**bold** and `code`, $x^2$, [docs](https://example.com), [here](/language), ![p](img/p.png)'
  );
  t.match(html, /<strong>bold<\/strong>/);
  t.match(html, /<code>code<\/code>/);
  t.match(html, /class="math math-inline" data-tex="x\^2"/);
  t.match(html, /<a href="https:\/\/example.com">docs<\/a>/);
  t.match(html, /<a href="\/language">here<\/a>/);
  t.match(html, /<img src="img\/p.png" alt="p">/);
  for (const url of ['https://a.b', 'http://a.b', 'mailto:a@b.c', '#x', '/p', 'p.png', '?q=1'])
    t.ok(isSafeUrl(url), url);
  for (const url of ['javascript:x', ' JAVASCRIPT:x', 'java\tscript:x', 'data:x', 'vbscript:x'])
    t.notOk(isSafeUrl(url), url);
  t.end();
});

test('notes: an out-of-range numeric entity in a URL does not throw (ticket 0381)', t => {
  for (const href of ['&#99999999;javascript:alert(1)', '&#x110000;javascript:x', '&#99999999;']) {
    t.doesNotThrow(() => isSafeUrl(href), `${href}: no throw`);
  }
  t.equal(isSafeUrl('&#99999999;javascript:alert(1)'), false, 'still refused');
  let html = '';
  t.doesNotThrow(
    () => (html = renderNoteMarkdown('[a](&#99999999;x) and *b*')),
    'the note renders'
  );
  t.ok(html.includes('<em>b</em>'), 'the rest of the note is intact');
  t.end();
});

test('markdown: a quote opening with a bold label is a callout (ticket 2113)', t => {
  const cases: [string, string][] = [
    ['> **Note**: read this `x`.', 'note'],
    ['> **Tip**\n> A shorter road.', 'tip'],
    ['> **Limit**: not supported yet; write `a..b`.', 'limit'],
    ['> **Try it.** Drag the point.', 'try'],
  ];
  for (const [source, kind] of cases) {
    const html = renderMarkdown(source);
    t.ok(html.startsWith(`<aside class="callout callout-${kind}">`), `${kind}: a callout`);
    t.ok(
      /<p class="callout-label"><svg[^>]*>.*<\/svg>[A-Z][a-z ]+<\/p>/.test(html),
      `${kind}: icon and label`
    );
    t.notOk(/<strong>/.test(html), `${kind}: the label is not repeated in the body`);
    t.notOk(/<p>[:.]/.test(html), `${kind}: no separator left at the body's start`);
  }
  t.ok(
    renderMarkdown('> **Note**: read `x`.').includes('<p>read <code class="nobreak">x</code>.</p>'),
    'the body'
  );
  t.equal(
    renderMarkdown('> A remark.').trim(),
    '<blockquote>\n<p>A remark.</p>\n</blockquote>',
    'a plain quote stays a quote'
  );
  t.ok(
    renderMarkdown('> **Warning**: x').startsWith('<blockquote>'),
    'another bold label stays a quote'
  );
  t.ok(
    renderMarkdown('> Text **Note** later').startsWith('<blockquote>'),
    'a label not at the start'
  );
  t.end();
});

test('markdown: a table has the site shape and a fence is highlighted (ticket 2113)', t => {
  const html = renderMarkdown(
    '| Name | What it is |\n| --- | --- |\n| `point` | a pair of reals that reads no axis at all |\n'
  );
  t.ok(html.startsWith('<div class="table-scroll"><table class="data-table"><thead>'), 'boxed');
  t.ok(html.includes('<th class="col-short">Name</th>'), 'a short column');
  t.ok(html.includes('<td class="col-text" data-label="What it is">'), 'a text column, labeled');
  const code = renderMarkdown('```json\n{"value": "x < 1"}\n```\n');
  t.ok(code.includes('<pre class="code" data-lang="json">'), 'a json block');
  t.ok(code.includes('<span class="hl-key">&quot;value&quot;</span>'), 'its key');
  t.ok(code.includes('<span class="hl-operator">&lt;</span>'), 'its expression, escaped');
  t.end();
});

test('markdown: a wrapped line inside a code span never starts a list (ticket 2113)', t => {
  const html = renderMarkdown(
    'Here `a * sin(k\n* x)` compiles as `2 * sin(3 * x)`; nothing is looked up.'
  );
  t.notOk(html.includes('<li>'), 'no list');
  t.ok(html.includes('<code>a * sin(k * x)</code>'), 'one code span');
  t.ok(renderMarkdown('A paragraph `x`.\n- a list item').includes('<li>'), 'a closed span: a list');
  t.ok(renderMarkdown('```\n`a\n* b\n```\n').includes('`a\n* b'), 'a fenced block is untouched');
  t.ok(renderMarkdown('Open `a\n\n* item').includes('<li>'), 'a blank line ends the span');
  t.end();
});
