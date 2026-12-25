/** The blog (ticket 2804): every post in `blog/` loads, and the format's rules. */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { compileProgram, composeRegistry } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { planDefinition } from '@versiera/plot/internals';
import { Window } from 'happy-dom';
import { loadBlogPost, longDate, sortPosts } from '../src/examples/blog.js';
import { renderBlogPost } from '../src/pages/blog.js';
import { blogHref, parseRoute } from '../src/pages/routes.js';

test('blog: every post loads', t => {
  const dir = new URL('../blog/', import.meta.url);
  for (const name of readdirSync(dir)) {
    if (name === 'README.md') continue;
    const file = `blog/${name}`;
    t.ok(name.endsWith('.md'), `${file} is markdown`);
    t.doesNotThrow(() => loadBlogPost(file, readFileSync(new URL(name, dir), 'utf8')), file);
  }
  t.end();
});

test('blog: a post is a title, then markdown', t => {
  const post = loadBlogPost(
    'blog/2026-12-23-a-field.md',
    '\r\n# Drawing `a` field\r\n\r\nThe *first*\r\nparagraph.\r\n\r\n## Next\r\n\r\nMore.\r\n'
  );
  t.deepEqual(post, {
    slug: '2026-12-23-a-field',
    date: '2026-12-23',
    title: 'Drawing a field',
    summary: 'The first paragraph.',
    body: 'The *first*\nparagraph.\n\n## Next\n\nMore.',
    parts: [{ kind: 'prose', markdown: 'The *first*\nparagraph.\n\n## Next\n\nMore.' }],
    figures: [],
  });
  t.equal(longDate(post.date), 'December 23, 2026');
  t.end();
});

test('blog: a mistake names the file', t => {
  const good = '# A\n\nB.\n';
  for (const name of ['a-field', '2026-12-23', '2026-02-30-a', '2026-13-01-a', '2026-12-23-A b'])
    t.throws(
      () => loadBlogPost(`blog/${name}.md`, good),
      /^ExampleFormatError: blog\/.*date and slug/,
      name
    );
  t.throws(() => loadBlogPost('blog/2026-12-23-a.md', 'No title.\n'), /starts with its title/);
  t.throws(() => loadBlogPost('blog/2026-12-23-a.md', ''), /starts with its title/);
  for (const body of ['', '## B\n\nC.', '- a\n- b', '```\nx\n```'])
    t.throws(
      () => loadBlogPost('blog/2026-12-23-a.md', `# A\n\n${body}`),
      /opens with a paragraph/
    );
  t.end();
});

test('blog: newest first, and the addresses', t => {
  const at = (slug: string) => loadBlogPost(`blog/${slug}.md`, '# A\n\nB.\n');
  t.deepEqual(
    sortPosts([at('2025-01-02-a'), at('2026-12-23-b'), at('2026-12-23-a')]).map(p => p.slug),
    ['2026-12-23-a', '2026-12-23-b', '2025-01-02-a']
  );
  t.deepEqual(parseRoute('/blog'), { page: 'blog', slug: null });
  t.deepEqual(parseRoute('/blog/2026-12-23-a/'), { page: 'blog', slug: '2026-12-23-a' });
  t.equal(blogHref('2026-12-23-a'), '/blog/2026-12-23-a');
  t.end();
});

// Ticket 2865: a `plot` block is a live plot.
const FENCE = '```';
const DEF = '{ "cells": [{ "value": "y = x" }] }';
const withBlock = (info: string, body: string) =>
  loadBlogPost(
    'blog/2026-12-23-a.md',
    `# A\n\nBefore.\n\n${FENCE}${info}\n${body}\n${FENCE}\n\nAfter.\n`
  );

test('2865: a plot block is a figure: a definition as JSON', t => {
  const post = withBlock(
    'plot',
    '{ "cells": [{ "value": "a := 2" }, { "value": "y = a * sin(x)" }] }'
  );
  t.deepEqual(
    post.parts.map(p => p.kind),
    ['prose', 'figure', 'prose'],
    'prose, the figure, prose'
  );
  const [figure] = post.figures;
  t.deepEqual(
    figure.definition,
    { cells: [{ value: 'a := 2' }, { value: 'y = a * sin(x)' }] },
    'the definition'
  );
  t.equal(figure.slug, '2026-12-23-a-1', 'numbered when it writes no id');
  t.deepEqual([figure.size, figure.show], ['medium', 'cells'], 'a guide figure by default');

  const json = withBlock(
    'plot id=wave size=large show=json',
    '{ "cells": [{ "value": "y = x" }] }'
  );
  t.deepEqual(json.figures[0].definition, { cells: [{ value: 'y = x' }] }, 'JSON: the definition');
  t.deepEqual(
    [json.figures[0].slug, json.figures[0].size, json.figures[0].show],
    ['wave', 'large', 'json'],
    'its attributes'
  );
  t.equal(withBlock('PLOT', DEF).figures.length, 1, 'the language in any case');
  t.end();
});

test('2865: any other block is code, and a bad figure names its line', t => {
  for (const info of ['', 'json', 'js', 'json id=a']) {
    const post = withBlock(info, '{ "cells": [] }');
    t.equal(post.figures.length, 0, `\`${info}\`: no figure`);
    t.deepEqual(post.parts, [{ kind: 'prose', markdown: post.body }], 'the body is prose');
  }
  t.throws(() => withBlock('plot', ''), /blog\/2026-12-23-a.md:5: the `plot` block is empty/);
  t.throws(() => withBlock('plot', '{ "cells": '), /2026-12-23-a.md:\d+: invalid JSON/);
  t.throws(
    () => withBlock('plot', 'y = sin(x)'),
    /2026-12-23-a.md:6: invalid JSON/,
    'statements are not a definition'
  );
  t.throws(() => withBlock('plot size=huge', DEF), /size/);
  t.throws(
    () =>
      loadBlogPost(
        'blog/2026-12-23-a.md',
        `# A\n\nB.\n\n${FENCE}plot id=p\n${DEF}\n${FENCE}\n\n${FENCE}plot id=p\n${DEF}\n${FENCE}\n`
      ),
    /used twice/
  );
  t.end();
});

test('2865: a post draws a box for each figure and mounts those near the screen', t => {
  const doc = new Window().document as unknown as Document;
  const el = doc.createElement('div');
  doc.body.append(el);
  const mounted: string[] = [];
  const teardown = renderBlogPost(el, withBlock('plot id=wave', DEF), {
    mountFigure: (_host, figure) => {
      mounted.push(figure.slug);
      return () => mounted.splice(mounted.indexOf(figure.slug), 1);
    },
  });
  t.equal(el.querySelectorAll('.guide-figure[data-figure="wave"]').length, 1, 'the figure');
  t.equal(el.querySelectorAll('.prose').length, 2, 'prose before and after it');
  t.equal(el.querySelector('pre'), null, 'and no code block');
  teardown();
  t.deepEqual(mounted, [], 'the teardown destroys its plots');
  t.end();
});

test('2865: every figure of every post plans without an error', t => {
  const context = { registry: composeRegistry([createExtendedLibrary()]) };
  const dir = new URL('../blog/', import.meta.url);
  for (const name of readdirSync(dir)) {
    if (name === 'README.md') continue;
    const post = loadBlogPost(`blog/${name}`, readFileSync(new URL(name, dir), 'utf8'));
    for (const figure of post.figures) {
      const { input, displayProblems } = planDefinition(figure.definition, context);
      const errors = [
        ...displayProblems.map(p => p.message),
        ...compileProgram(input, context)
          .diagnostics.filter(d => d.severity === 'error')
          .map(d => d.message),
      ];
      t.deepEqual(figure.meta.expectError ? [] : errors, [], `blog/${name}#${figure.slug}`);
    }
  }
  t.end();
});
