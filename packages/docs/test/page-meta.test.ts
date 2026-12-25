/**
 * An example page's meta tags (ticket 2699): the description read from
 * its first note, the tags, and the page the build writes for it.
 */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { loadExample } from '../src/examples/load.js';
import {
  DESCRIPTION_MAX,
  clip,
  descriptionOf,
  metaTags,
  plainText,
  previewTitle,
  siteUrl,
  withPageMeta,
  withTags,
} from '../src/examples/page-meta.js';

const root = new URL('../', import.meta.url);
const indexHtml = readFileSync(new URL('index.html', root), 'utf8');

test('2699: plainText keeps the words of markdown and inline math', t => {
  t.equal(plainText('Drag `d`, the **stars**, or [a dot](#x).'), 'Drag d, the stars, or a dot.');
  t.equal(plainText('units of $\\lambda/D$, so $x = \\pi r$'), 'units of λ/D, so x = π r');
  t.equal(plainText('a\n\nb   c'), 'a b c', 'white space collapses');
  t.end();
});

test('2699: clip cuts at a word, with an ellipsis', t => {
  t.equal(clip('short'), 'short');
  const long = 'word '.repeat(100).trim();
  const cut = clip(long);
  t.ok(cut.length <= DESCRIPTION_MAX, 'within the limit');
  t.ok(cut.endsWith('word…'), 'at a word');
  t.end();
});

test('2699: the description is the first paragraph after the heading', t => {
  const definition = {
    cells: [{ text: '# Title\n\nFirst `x` paragraph.\n\nSecond.' }, { value: 'y = x' }],
  };
  t.equal(descriptionOf(definition), 'First x paragraph.');
  t.equal(descriptionOf({ cells: [{ value: 'y = x' }] }), '', 'no note: none');
  t.end();
});

test('2699: an example page has its own title and tags', t => {
  // A share page (`infra/api/share.ts`) adds its tags to the deployed
  // 404.html, a copy of this file, and removes none: the site's own would be doubled.
  t.notOk(
    /name="description"|property="og:|name="twitter:/.test(indexHtml),
    'index.html carries no preview tags of its own'
  );
  const page = withPageMeta(indexHtml, {
    title: 'Sine & "waves"',
    description: 'A <b> description',
    url: siteUrl('https://example.org/site/', 'examples/sine'),
    image: {
      url: siteUrl('https://example.org/site', 'examples/sine/preview.webp'),
      width: 320,
      height: 240,
      type: 'image/webp',
      alt: 'The plot',
    },
  });
  t.ok(
    page.includes('<title>Sine &amp; &quot;waves&quot; · Versiera</title>'),
    'the title, escaped'
  );
  t.equal(page.match(/name="description"/g)?.length, 1, 'one description');
  t.equal(page.match(/property="og:title"/g)?.length, 1, 'one og:title');
  t.ok(page.includes('content="A &lt;b&gt; description"'), 'the description, escaped');
  t.ok(page.includes('<link rel="canonical" href="https://example.org/site/examples/sine" />'));
  t.ok(
    page.includes(
      'property="og:image" content="https://example.org/site/examples/sine/preview.webp"'
    ),
    'an absolute image URL'
  );
  t.ok(
    page.includes('name="twitter:card" content="summary"'),
    'a small image takes the small card'
  );
  t.ok(page.indexOf('og:image') < page.indexOf('</head>'), 'in the head');
  const card = withPageMeta(indexHtml, {
    title: 'T',
    description: '',
    url: null,
    image: {
      url: 'https://example.org/p.jpg',
      width: 1200,
      height: 630,
      type: 'image/jpeg',
      alt: 'T',
    },
  });
  t.ok(
    card.includes('name="twitter:card" content="summary_large_image"'),
    'a card-sized image takes the large card'
  );
  const bare = withPageMeta(indexHtml, { title: 'T', description: '', url: null, image: null });
  t.notOk(
    /og:url|og:image|canonical|name="description"/.test(bare),
    'no address: no URL or image tags'
  );
  t.throws(() =>
    withPageMeta('<html></html>', { title: 'T', description: '', url: null, image: null })
  );
  t.end();
});

test('2699: every gallery example has a description', t => {
  const dir = new URL('examples/', root);
  const missing: string[] = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'README.md')) {
    const ex = loadExample(`examples/${f}`, readFileSync(new URL(f, dir), 'utf8'), {
      prose: false,
    });
    const d = descriptionOf(ex.definition);
    if (d.length < 20 || /[$`\\]/.test(d)) missing.push(`${f}: ${JSON.stringify(d)}`);
  }
  t.deepEqual(missing, [], 'a sentence of plain text each');
  t.end();
});

test("2871: a page of the site's own keeps its title and gets its tags", t => {
  const html = '<head><title>Names &amp; values · Versiera</title>\n  </head>';
  t.equal(previewTitle('/guide/names', html), 'Names & values', "without the site's name");
  t.equal(previewTitle('/', '<title>Versiera: a calculator</title>'), 'Versiera', 'the front page');
  const meta = { title: 'Names & values', description: 'D', url: 'https://a.b/', image: null };
  const page = withTags(html, meta);
  t.ok(page.includes('<title>Names &amp; values · Versiera</title>'), 'its title stays');
  t.ok(page.includes(`${metaTags(meta)}\n  </head>`), 'the tags end the head');
  t.throws(() => withTags('<html></html>', meta), /no <\/head>/);
  t.end();
});
