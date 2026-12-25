/**
 * Ticket 2257: the dev server's Save to file writes a definition back
 * into its corpus file. Over the whole corpus: the layout parses back to
 * the definition and is stable, and replacing a block changes that
 * block only.
 */
import test from 'tape';
import { corpusFiles } from './corpus-files.js';
import { findBlocks } from '../src/examples/load.js';
import { definitionFile, formatDefinition, replaceDefinitionBlock } from '../src/dev-save.js';

/** `id`'s block in `markdown`: its text, and the file around it. */
const split = (markdown: string, id: string): { inside: string; outside: string } => {
  const lines = markdown.split('\n');
  const { json } = findBlocks('', lines, 0);
  const b = json.find(b => b.attributes.split(/\s+/).includes(`id=${id}`)) ?? json[0];
  return {
    inside: lines.slice(b.open + 1, b.close).join('\n'),
    outside: [...lines.slice(0, b.open + 1), ...lines.slice(b.close)].join('\n'),
  };
};

test('dev save: every corpus definition formats to JSON that parses back, stably', t => {
  let n = 0;
  for (const entry of corpusFiles()) {
    let definition: unknown;
    try {
      definition = entry.load().definition;
    } catch {
      continue; // a malformed file is the loader's tests' to report
    }
    const text = formatDefinition(definition);
    if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(definition)) {
      t.fail(`${entry.label}: does not parse back to the definition`);
    } else if (formatDefinition(JSON.parse(text)) !== text) {
      t.fail(`${entry.label}: formatting it again changes it`);
    } else n++;
  }
  t.ok(n > 100, `${n} definitions`);
  t.end();
});

test('dev save: a saved definition leaves out its version', t => {
  const text = formatDefinition({ version: 1, cells: [{ value: 'y = x' }] });
  t.deepEqual(JSON.parse(text), { cells: [{ value: 'y = x' }] });
  t.end();
});

test('dev save: a saved block replaces its own block and nothing else', t => {
  let n = 0;
  for (const entry of corpusFiles()) {
    const target = definitionFile({
      home: entry.home,
      slug: entry.slug,
      page: entry.file.replace(/\.md$/, ''),
    });
    if (!target || entry.slug.includes('/')) continue;
    const text = entry.text.replace(/\r\n?/g, '\n');
    const before = split(text, entry.slug);
    if (replaceDefinitionBlock(text, entry.slug, before.inside) !== text) {
      t.fail(`${entry.label}: writing its own block back changes the file`);
      continue;
    }
    const after = split(replaceDefinitionBlock(text, entry.slug, '{ "cells": [] }'), entry.slug);
    if (after.inside !== '{ "cells": [] }' || after.outside !== before.outside) {
      t.fail(`${entry.label}: the save touched more than its block`);
    } else n++;
  }
  t.ok(n > 100, `${n} blocks`);
  t.end();
});

test('dev save: the file a page saves to', t => {
  t.deepEqual(definitionFile({ home: 'examples', slug: 'beats' }), {
    file: 'examples/beats.md',
    id: 'beats',
  });
  t.deepEqual(definitionFile({ home: 'guide', slug: 'notes', page: 'cells' }), {
    file: 'guide/cells.md',
    id: 'notes',
  });
  t.equal(definitionFile({ home: 'examples', slug: '../package' }), null, 'no path outside');
  t.equal(definitionFile({ home: 'guide', slug: 'notes' }), null, 'a figure needs its page');
  t.throws(
    () => replaceDefinitionBlock('```json id=a\n{}\n```\n```json id=b\n{}\n```', 'c', '{}'),
    /no `json` block for `c`/,
    'no block for the id among several'
  );
  t.equal(
    formatDefinition({ view: { 'x-range': [-1, 1] }, cells: [{ value: 'y = x' }] }),
    '{\n  "view": { "x-range": [-1, 1] },\n  "cells": [\n    { "value": "y = x" }\n  ]\n}'
  );
  t.end();
});
