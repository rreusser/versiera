// The checked-in glyph modules match what the pinned katex's fonts
// generate (ticket 0622). After a katex upgrade: `npm run glyphs`.
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateGlyphModules, glyphDir } from '../scripts/glyphs.js';

test('src/glyphs is fresh: `npm run glyphs --workspace=packages/tex` regenerates it', async t => {
  const files = await generateGlyphModules();
  t.deepEqual(readdirSync(glyphDir).sort(), [...files.keys()].sort(), 'the same files');
  const stale = [...files].filter(([f, src]) => readFileSync(join(glyphDir, f), 'utf8') !== src);
  t.deepEqual(
    stale.map(([f]) => f),
    [],
    'every module as generated'
  );
  t.equal(files.size, 19, '18 fonts and the loader');
});
