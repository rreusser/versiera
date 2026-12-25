/**
 * The gallery's bar (D23 A2 G1, ticket 0837): an example's first
 * paragraph, the excerpt its gallery card shows (the first note cell's,
 * ticket 1421), says what the plot shows, not which ADR or ticket it
 * exercises. So the excerpt of every
 * file in `examples/` names no ADR (`D23`, "ADR") and no ticket
 * ("ticket", a ticket number such as `0837` or `#0837`). A year such as
 * 1748 is not a ticket number: ticket numbers are written with a leading
 * zero.
 */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadExample } from '../src/examples/load.js';
import { GALLERY_SECTIONS, summary } from '../src/pages/gallery.js';
import { CORPUS_HOMES } from './corpus-files.js';

const RULES: ReadonlyArray<[RegExp, string]> = [
  [/\bADR\b/, 'names an ADR'],
  [/\bD\d+\b/, 'names an ADR'],
  [/\btickets?\b/i, 'names a ticket'],
  [/#\d{3,4}\b/, 'names a ticket'],
  [/(?<!\d|\d[.,])0\d{3}(?!\d|[.,]\d)/, 'names a ticket'],
];

/** What is wrong with an example's excerpt: one line per rule it breaks, with the match. */
function excerptProblems(label: string, text: string): string[] {
  const first = summary(loadExample(label, text, { prose: false }));
  if (!first) return ['has no first paragraph'];
  const out: string[] = [];
  for (const [re, what] of RULES) {
    const m = re.exec(first);
    if (m) out.push(`${what}: "${m[0]}"`);
  }
  return out;
}

/** An example whose first note cell is `note`, after a cell and before another note. */
const synthetic = (note: string): string =>
  [
    '---',
    'tags: [synthetic]',
    '---',
    '',
    '```json',
    JSON.stringify({
      cells: [{ value: 'y = x' }, { text: note }, { value: 'y = 2x' }, { text: 'Later, D23.' }],
    }),
    '```',
    '',
  ].join('\n');

test('gallery lint: an excerpt that cites a ticket or an ADR fails', t => {
  t.deepEqual(excerptProblems('x.md', synthetic('A sine wave, drawn as ticket 0812 asked.')), [
    'names a ticket: "ticket"',
    'names a ticket: "0812"',
  ]);
  t.deepEqual(excerptProblems('x.md', synthetic('Pinned by #0812.')), [
    'names a ticket: "#0812"',
    'names a ticket: "0812"',
  ]);
  t.deepEqual(excerptProblems('x.md', synthetic('The view follows D27.')), ['names an ADR: "D27"']);
  t.deepEqual(excerptProblems('x.md', synthetic('As the ADR says.')), ['names an ADR: "ADR"']);
  t.deepEqual(
    excerptProblems('x.md', synthetic('# Heading\n\nFirst.\n\nSecond, from ticket 0812.')),
    [],
    'only the first paragraph of the first note counts'
  );
  t.deepEqual(
    excerptProblems(
      'x.md',
      ['---', 'tags: [x]', '---', '', '```json', '{ "cells": [] }', '```'].join('\n')
    ),
    ['has no first paragraph'],
    'an example with no note has no excerpt'
  );
  t.deepEqual(
    excerptProblems(
      'x.md',
      synthetic('Agnesi described it in 1748; the root is 1.4616 and the value 0.0123.')
    ),
    [],
    'a year and decimals are not ticket numbers'
  );
  t.end();
});

test('gallery lint: every example says what it shows, not which ticket or ADR', t => {
  const dir = CORPUS_HOMES.examples;
  const files = readdirSync(dir).filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md');
  t.ok(files.length > 0, 'the gallery has examples');
  for (const file of files.sort()) {
    const problems = excerptProblems(`examples/${file}`, readFileSync(join(dir, file), 'utf8'));
    t.deepEqual(problems, [], `examples/${file}`);
  }
  t.end();
});

// Ticket 2140: the gallery is in sections, and an example names its own.
test('gallery lint: every example names a section of the gallery', t => {
  const dir = CORPUS_HOMES.examples;
  const known = GALLERY_SECTIONS.map(s => s.id as string);
  const files = readdirSync(dir).filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md');
  const used = new Set<string>();
  for (const file of files.sort()) {
    const { meta } = loadExample(`examples/${file}`, readFileSync(join(dir, file), 'utf8'), {
      prose: false,
    });
    t.ok(
      meta.section !== undefined && known.includes(meta.section),
      `examples/${file}: section \`${meta.section ?? ''}\` is one of ${known.join(', ')}`
    );
    if (meta.section !== undefined) used.add(meta.section);
    // Kept for the compiler's sake, not a reader's (ticket 2808).
    if (meta.section === 'adversarial') {
      t.ok(meta.draft, `examples/${file}: an adversarial example has \`draft: true\``);
    }
  }
  t.deepEqual(
    known.filter(id => !used.has(id)),
    [],
    'every section has an example'
  );
  t.end();
});

test('gallery lint: every example opens with a note that starts with its title', t => {
  const dir = CORPUS_HOMES.examples;
  const files = readdirSync(dir).filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md');
  for (const file of files) {
    const { definition, meta } = loadExample(
      `examples/${file}`,
      readFileSync(join(dir, file), 'utf8'),
      { prose: false }
    );
    const first = (definition as { cells: { text?: string }[] }).cells[0]?.text ?? '';
    if (!first.startsWith(`# ${meta.title}\n\n`)) t.fail(`examples/${file}: no \`# Title\` first`);
  }
  t.pass(`${files.length} examples`);
  t.end();
});
