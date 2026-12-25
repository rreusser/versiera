/**
 * Gallery thumbnails are current (ticket 0571): every example has one
 * per theme, made from its present plot, and no file is
 * left over. Fix a failure with `npm run thumbnails` (needs the libraries
 * built and Chromium, like `npm run test:images`).
 */
import test from 'tape';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PREVIEW,
  THUMBNAIL,
  indexThumbnails,
  parsePreviewFile,
  previewFile,
  parseThumbnailFile,
  thumbnailFile,
} from '../src/examples/thumbnails.js';
import { previewKey, previewStatus, thumbnailKey, thumbnailStatus } from './thumbnails.js';

test('thumbnails: names round-trip; other names are ignored', t => {
  t.equal(thumbnailFile('sine-wave', '0123abcd', 'dark'), 'sine-wave.0123abcd.dark.webp');
  t.deepEqual(parseThumbnailFile('/assets/x/sine-wave.0123abcd.light.webp'), {
    slug: 'sine-wave',
    key: '0123abcd',
    theme: 'light',
  });
  t.equal(parseThumbnailFile('sine-wave.light.webp'), null, 'no key');
  t.equal(parseThumbnailFile('sine-wave.0123abcd.light.png'), null, 'not WebP');
  const index = indexThumbnails({
    '../../thumbnails/a.0123abcd.dark.webp': '/a-dark',
    '../../thumbnails/a.0123abcd.light.webp': '/a-light',
    '../../thumbnails/README.md': '/x',
  });
  t.deepEqual([...index], [['a', { dark: '/a-dark', light: '/a-light' }]]);
  t.end();
});

/** An example file around a definition's JSON text. */
const example = (json: string, head = '', after = '') =>
  `---\n${head}---\n\n\`\`\`json\n${json}\n\`\`\`\n${after}`;

test('thumbnails: the key follows the plot alone (D23 A4: no baselines)', t => {
  const plot = '{ "view": { "aspect": 1 }, "cells": [{ "value": "y = x" }] }';
  const a = thumbnailKey(example(plot));
  t.match(a, /^[0-9a-f]{8}$/);
  const same: [string, string][] = [
    ['stable', example(plot)],
    ['wrapped over more lines', example(JSON.stringify(JSON.parse(plot), null, 2))],
    ['line endings', example(plot).replace(/\n/g, '\r\n')],
    ['the frontmatter', example(plot, 'tags: [a]\norder: 2\nsee: [points]\ndraft: true\n')],
  ];
  for (const [what, source] of same) {
    t.equal(thumbnailKey(source), a, `the same picture: ${what}`);
    t.equal(previewKey(source), previewKey(example(plot)), `the same card: ${what}`);
  }
  t.notEqual(thumbnailKey(example(plot.replace('y = x', 'y = 2x'))), a, 'a cell changed');
  t.notEqual(thumbnailKey(example(plot.replace('1', '2'))), a, 'the view changed');
  const script = (body: string) => example(plot, '', `\n\`\`\`js\n${body}\n\`\`\`\n`);
  t.notEqual(thumbnailKey(script('plot.a();')), a, 'a script draws too');
  t.notEqual(thumbnailKey(script('plot.a();')), thumbnailKey(script('plot.b();')), 'and changes');
  t.end();
});

test('thumbnails: status lists missing and stale files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'thumbs-'));
  try {
    const examples = join(dir, 'examples');
    const thumbs = join(dir, 'thumbnails');
    for (const d of [examples, thumbs]) mkdirSync(d);
    writeFileSync(join(examples, 'one.md'), example('{}'));
    writeFileSync(join(examples, 'README.md'), 'not an example');
    const key = thumbnailKey(example('{}'));
    writeFileSync(join(thumbs, thumbnailFile('one', key, 'dark')), '');
    writeFileSync(join(thumbs, 'gone.0123abcd.dark.webp'), '');
    const s = thumbnailStatus(examples, thumbs);
    t.deepEqual(
      s.wanted.map(w => w.file),
      [thumbnailFile('one', key, 'dark'), thumbnailFile('one', key, 'light')]
    );
    t.deepEqual(
      s.missing.map(w => w.file),
      [thumbnailFile('one', key, 'light')]
    );
    t.deepEqual(s.stale, ['gone.0123abcd.dark.webp']);
    // An edit changes the key: both become missing, the old ones stale.
    writeFileSync(join(examples, 'one.md'), example('{ "cells": [] }'));
    const after = thumbnailStatus(examples, thumbs);
    t.equal(after.missing.length, 2);
    t.ok(after.stale.includes(thumbnailFile('one', key, 'dark')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  t.end();
});

test('thumbnails: every example has a current thumbnail per theme', t => {
  const { wanted, missing, stale } = thumbnailStatus();
  const fix = 'run `npm run thumbnails` (after `npm run build:libs`)';
  t.ok(
    wanted.length > 0,
    `${wanted.length} thumbnails wanted (${THUMBNAIL.width}×${THUMBNAIL.height})`
  );
  t.deepEqual(
    missing.map(m => m.file),
    [],
    missing.length ? `missing or out of date: ${fix}` : 'none missing or out of date'
  );
  t.deepEqual(stale, [], stale.length ? `left over: ${fix}` : 'none left over');
  t.end();
});

test('2700: preview names round-trip; the key is not the thumbnail key', t => {
  t.equal(previewFile('sine-wave', '0123abcd'), 'sine-wave.0123abcd.jpg');
  t.deepEqual(parsePreviewFile('previews/sine-wave.0123abcd.jpg'), {
    slug: 'sine-wave',
    key: '0123abcd',
  });
  t.equal(parsePreviewFile('sine-wave.0123abcd.light.webp'), null, 'a thumbnail is not one');
  t.notEqual(previewKey(example('{}')), thumbnailKey(example('{}')), 'its size is in its key');
  t.end();
});

test('2700: every example has a current link-preview card', t => {
  const { wanted, missing, stale } = previewStatus();
  const fix = 'run `npm run thumbnails` (after `npm run build:libs`)';
  t.ok(wanted.length > 0, `${wanted.length} cards wanted (${PREVIEW.width}×${PREVIEW.height})`);
  t.deepEqual(
    missing.map(m => m.file),
    [],
    missing.length ? `missing or out of date: ${fix}` : 'none missing or out of date'
  );
  t.deepEqual(stale, [], stale.length ? `left over: ${fix}` : 'none left over');
  t.end();
});
