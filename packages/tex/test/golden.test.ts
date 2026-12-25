/**
 * Golden outlines (ticket 0624): every corpus formula's width, ascent,
 * descent, part count and a hash of its segments rounded to 1/1000 em,
 * against `golden.json`. The walker reads KaTeX internals, so a KaTeX
 * upgrade (or a walker change) shows up here as a diff to review:
 *
 *   npm run golden --workspace=packages/tex     rewrite golden.json
 */
import test from 'tape';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTexTypesetter, isTexError, type TypesetResult } from '../src/main.js';
import { corpus } from './corpus.js';

const file = join(dirname(fileURLToPath(import.meta.url)), 'golden.json');
const update = process.argv.includes('--update');

type Golden = Record<string, string>;

/** FNV-1a over the segments rounded to 1/1000 em. */
function hash(r: Extract<TypesetResult, { parts: unknown }>): string {
  let h = 0x811c9dc5;
  for (const p of r.parts) {
    for (const v of p.segments) {
      const n = Math.round(v * 1000) | 0;
      for (let k = 0; k < 4; k++) {
        h ^= (n >>> (8 * k)) & 0xff;
        h = Math.imul(h, 0x01000193);
      }
    }
    h ^= 0xff; // part boundary
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** One line per formula, so a diff names what moved. */
function summary(r: TypesetResult): string {
  if (isTexError(r)) return `error: ${r.error}`;
  const f = (v: number) => v.toFixed(3);
  const segs = r.parts.reduce((a, p) => a + p.segments.length / 4, 0);
  return `w ${f(r.width)} a ${f(r.ascent)} d ${f(r.descent)} parts ${r.parts.length} segments ${segs} hash ${hash(r)}`;
}

test('golden outlines: the corpus typesets as recorded in test/golden.json', async t => {
  const tex = createTexTypesetter();
  const actual: Golden = {};
  for (const [id, src, display = true] of corpus) {
    actual[id] = summary(await tex.typeset(src, { display }));
  }
  if (update) {
    writeFileSync(file, JSON.stringify(actual, null, 2) + '\n');
    t.pass(`wrote ${file}`);
    return;
  }
  const golden = JSON.parse(readFileSync(file, 'utf8')) as Golden;
  t.deepEqual(Object.keys(actual), Object.keys(golden), 'the same formulas');
  for (const id of Object.keys(actual)) t.equal(actual[id], golden[id], id);
});
