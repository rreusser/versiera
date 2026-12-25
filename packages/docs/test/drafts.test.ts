/**
 * Draft examples (ticket 2808): a build holds nothing of one, its links
 * become text, and nothing the site cannot do without names one.
 */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { build, type Rollup } from 'vite';
import {
  draftSlugs,
  hidesDrafts,
  isDraft,
  unlinkDrafts,
  withoutDrafts,
} from '../src/examples/drafts.js';
import { loadExample } from '../src/examples/load.js';
import { HERO_SLIDES } from '../src/pages/landing-slides.js';
import { DOCS_DIR, previewKey, thumbnailKey } from './thumbnails.js';

const source = (line: string): string =>
  [
    '---',
    'tags: [x]',
    ...(line ? [line] : []),
    '---',
    '',
    '```json',
    '{ "cells": [] }',
    '```',
    '',
  ].join('\n');

test('drafts: `draft` in the frontmatter', t => {
  const load = (line: string) => loadExample('x.md', source(line), { prose: false }).meta.draft;
  for (const [line, draft] of [
    ['', undefined],
    ['draft: true', true],
    ['draft: false', undefined],
  ] as const) {
    t.equal(load(line), draft, `loader: "${line}"`);
    t.equal(isDraft(source(line)), draft === true, `build: "${line}"`);
  }
  t.throws(
    () => load('draft: yes'),
    /x\.md:3.*`draft` must be `true` or `false`/,
    'any other value'
  );
  t.notOk(isDraft(source('') + '\ndraft: true\n'), 'only the frontmatter counts');
  t.end();
});

test('drafts: marking one leaves its thumbnails and card current', t => {
  t.equal(thumbnailKey(source('draft: true')), thumbnailKey(source('')));
  t.equal(previewKey(source('draft: true')), previewKey(source('')));
  t.end();
});

test('drafts: a link to one is its text', t => {
  const drafts = new Set(['a-b']);
  for (const [from, to] of [
    ['See [the *pair*](/examples/a-b).', 'See the *pair*.'],
    ['[a [b] $x$](/examples/a-b/?s=1#top)', 'a [b] $x$'],
    ['[old](#/examples/a-b)', 'old'],
    ['[x](/examples/a-b-c) [y](/guide/a-b)', '[x](/examples/a-b-c) [y](/guide/a-b)'],
    ['[p, q] and [z](/examples/a-b)', '[p, q] and z'],
  ]) {
    t.equal(unlinkDrafts(from, drafts), to, from);
  }
  t.end();
});

test('drafts: a build hides them, the dev server shows them, DOCS_DRAFTS decides', t => {
  const before = process.env.DOCS_DRAFTS;
  delete process.env.DOCS_DRAFTS;
  t.equal(hidesDrafts('build'), true);
  t.equal(hidesDrafts('serve'), false);
  process.env.DOCS_DRAFTS = 'show';
  t.equal(hidesDrafts('build'), false);
  process.env.DOCS_DRAFTS = 'hide';
  t.equal(hidesDrafts('serve'), true);
  process.env.DOCS_DRAFTS = 'no';
  t.throws(() => hidesDrafts('build'), /DOCS_DRAFTS/);
  if (before === undefined) delete process.env.DOCS_DRAFTS;
  else process.env.DOCS_DRAFTS = before;
  t.end();
});

test('drafts: the bundle holds nothing of one', async t => {
  // `three-body-choreographies` is linked from `lagrange-points`.
  const draft = 'three-body-choreographies';
  const out = (await build({
    root: DOCS_DIR,
    configFile: false,
    logLevel: 'silent',
    plugins: [withoutDrafts(DOCS_DIR, new Set([draft]))],
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: ['corpus', 'thumbnail-urls'].map(m => join(DOCS_DIR, `src/pages/${m}.ts`)),
        preserveEntrySignatures: 'strict',
        external: /^@versiera\//,
      },
    },
  })) as Rollup.RollupOutput;
  const text = out.output.map(o => (o.type === 'chunk' ? o.code : o.fileName)).join('\n');
  t.ok(text.includes('lagrange-points'), 'another example is there');
  t.ok(/lagrange-points\.\w+\.dark-[\w-]+\.webp/.test(text), 'and its thumbnail');
  t.notOk(text.includes(draft), 'the draft is not, by name');
  t.end();
});

test('drafts: no hero slide and no blog post names one', t => {
  const drafts = draftSlugs(DOCS_DIR);
  t.deepEqual(
    HERO_SLIDES.map(s => s.slug).filter(s => drafts.has(s)),
    [],
    'the front page draws these: take the slide out first'
  );
  const blog = join(DOCS_DIR, 'blog');
  for (const file of readdirSync(blog).filter(f => f.endsWith('.md') && f !== 'README.md')) {
    const post = readFileSync(join(blog, file), 'utf8');
    t.equal(unlinkDrafts(post, drafts), post, `blog/${file} links to no draft`);
  }
  t.end();
});
