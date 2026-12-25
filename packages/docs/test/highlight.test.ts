/**
 * Ticket 2113: the site's highlighter (`src/highlight.ts`), the code
 * colors' contrast, and the table shape's column rule.
 */
import test from 'tape';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { highlight, highlightExpression, languageOf } from '../src/highlight.js';
import { codeBlockHtml } from '../src/code-block.js';
import { columnKind, isSamples } from '../src/tables.js';

const unescape = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

/** The `[kind, text]` runs of highlighted HTML; plain text is kind `''`. */
function runs(html: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /<span class="hl-([a-z]+)">([^<]*)<\/span>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    if (m[1]) out.push([m[1], unescape(m[2])]);
    else if (m[3].trim()) out.push(['', unescape(m[3].trim())]);
  }
  return out;
}
const kindOf = (html: string, text: string) => runs(html).find(([, t]) => t === text)?.[0];

test('highlight: every language keeps every character, escaped', t => {
  const samples: [string, string][] = [
    ['json', '{ "a": "<b>&", "value": "y = x < 1" }'],
    ['js', 'const s = "<script>" && a < b; // <tag>'],
    ['wgsl', 'fn f(a: f32) -> f32 { return a < 1.0; } // <x>'],
    ['versiera', "y = x < 1 && text('<b>') … → 2"],
    ['bash', 'echo <x> && ls'],
  ];
  for (const [lang, code] of samples) {
    const html = highlight(code, lang);
    t.notOk(/<(?!\/?span)/.test(html), `${lang}: no tag but spans`);
    t.equal(unescape(html), code, `${lang}: the text is the source`);
  }
  t.end();
});

test('highlight: json', t => {
  const html = highlight('{"view": {"x": [-5, 5.5]}, "ok": true, "s": "a"}', 'json');
  t.equal(kindOf(html, '"view"'), 'key', 'a key');
  t.equal(kindOf(html, '-5'), 'number', 'a number');
  t.equal(kindOf(html, 'true'), 'literal', 'a literal');
  t.equal(kindOf(html, '"a"'), 'string', 'a string');
  t.equal(kindOf(html, '{'), 'punctuation', 'punctuation');
  const cell = highlight('{"value": "y = sin(x)", "id": "f"}', 'json');
  t.equal(kindOf(cell, 'sin'), 'function', "a value key's string is an expression");
  t.equal(kindOf(cell, '='), 'operator', 'its operator');
  t.equal(kindOf(cell, '"f"'), 'string', 'another key is a string');
  t.end();
});

test('highlight: js', t => {
  const html = highlight(
    "import { Plot } from 'x';\nconst p = await Plot.create(el); // go",
    'javascript'
  );
  t.equal(kindOf(html, 'import'), 'keyword');
  t.equal(kindOf(html, "'x'"), 'string');
  t.equal(kindOf(html, 'Plot'), 'type');
  t.equal(kindOf(html, 'create'), 'function');
  t.equal(kindOf(html, '// go'), 'comment');
  t.equal(languageOf('ts'), 'ts', 'ts is highlighted too');
  t.end();
});

test('highlight: wgsl', t => {
  const html = highlight(
    '@fragment fn main(p: vec2f) -> f32 { let r = length(p); return 1.0f; }',
    'wgsl'
  );
  t.equal(kindOf(html, '@fragment'), 'keyword', 'an attribute');
  t.equal(kindOf(html, 'fn'), 'keyword');
  t.equal(kindOf(html, 'vec2f'), 'type');
  t.equal(kindOf(html, 'length'), 'function');
  t.equal(kindOf(html, '1.0f'), 'number');
  t.end();
});

test('highlight: Versiera, by the parser tokenizer', t => {
  // By the name a guide's fence and the editor give it (ticket 2875).
  t.equal(kindOf(highlight('y = sin(x)', 'versiera'), 'sin'), 'function', 'the name `versiera`');
  const html = highlightExpression("f(x) := if(x > 0, 2i, 'a') + true");
  t.equal(kindOf(html, 'f'), 'function');
  t.equal(kindOf(html, ':='), 'operator');
  t.equal(kindOf(html, '2i'), 'number', 'an imaginary number');
  t.equal(kindOf(html, "'a'"), 'string');
  t.equal(kindOf(html, 'true'), 'literal');
  t.equal(kindOf(html, ','), 'punctuation');
  const odd = highlightExpression('a … sin(b)');
  t.equal(kindOf(odd, 'sin'), 'function', 'after a character the tokenizer rejects');
  t.end();
});

test('code blocks: a copy button from three lines', t => {
  t.notOk(codeBlockHtml('a\nb', 'js').includes('copy-code'), 'two lines: none');
  t.ok(codeBlockHtml('a\nb\nc\n', 'js').includes('copy-code'), 'three lines');
  t.ok(codeBlockHtml('x', 'json').includes('data-lang="json"'), 'the language');
  t.end();
});

test('tables: a column of names is short, a column of sentences is text', t => {
  t.equal(
    columnKind([
      { text: 'point', code: true },
      { text: 'curve', code: true },
    ]),
    'short'
  );
  t.equal(columnKind([{ text: 'x'.repeat(35), code: true }]), 'short', 'one code span up to 40');
  t.equal(columnKind([{ text: 'a real number that reads one axis', code: false }]), 'text');
  const sample = (source: string) => ({
    text: source.replace(/`/g, ''),
    code: false,
    samples: isSamples(source),
  });
  const samples = [sample('`polygon(p, q, …)`, `circle(c, r)`'), sample('')];
  t.equal(columnKind(samples), 'code', 'samples wrap between them');
  t.equal(columnKind([...samples, sample('`f` of a real number, or a set')]), 'text');
  t.end();
});

/** The custom properties set in a `selector { … }` block of `css` (the last block wins). */
function properties(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace(/[[\]'().]/g, '\\$&');
  for (const m of css.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, 'g'))) {
    for (const p of m[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)) out.set(p[1], p[2].trim());
  }
  return out;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb color: ${hex}`);
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// On --code-bg (a code block) and on --bg-subtle (the editor's JSON text
// box, ticket 2128).
test('code colors: at least 4.5:1 on --code-bg and --bg-subtle in both themes', t => {
  const css = readFileSync(fileURLToPath(new URL('../src/style.css', import.meta.url)), 'utf8');
  for (const selector of [':root', "[data-theme='dark']"]) {
    const vars = properties(css, selector);
    const colors = [...vars].filter(([k]) => k.startsWith('--hl-') || k === '--code-text');
    t.ok(colors.length >= 10, `${selector}: ${colors.length} code colors`);
    for (const background of ['--code-bg', '--bg-subtle']) {
      const bg = vars.get(background)!;
      for (const [name, value] of colors) {
        const ratio = contrast(value, bg);
        t.ok(ratio >= 4.5, `${selector} ${name} ${value} on ${bg}: ${ratio.toFixed(2)}:1`);
      }
    }
  }
  t.end();
});
