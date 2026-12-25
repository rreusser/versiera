// Importing `@versiera/tex` must load no KaTeX and no glyph data (D35 X2,
// A1): the entry module reaches them only through `import('./typeset.js')`,
// and the typesetter reaches each font only through `glyphs/fonts.ts`'s
// `import()`s. The bundler-level check is `npm run size` (the `tex`
// bundle and its `lazyOnly` list); these read the source.
import test from 'tape';
import { readFileSync } from 'node:fs';
import type { TexTypesetter as PlotTexTypesetter } from '@versiera/plot';
import { createTexTypesetter, isTexError } from '../src/main.js';

const imports = (file: string) => {
  const src = readFileSync(new URL(file, import.meta.url), 'utf8');
  const statics = [
    ...src.matchAll(/^\s*(?:import|export)\b(?!\s+type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm),
  ].map(m => m[1]);
  const dynamic = [
    ...new Set([...src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1])),
  ];
  return { statics, dynamic };
};

test('the entry module imports KaTeX only dynamically', t => {
  const { statics, dynamic } = imports('../src/main.ts');
  t.deepEqual(statics, [], 'no static value import');
  t.deepEqual(dynamic, ['./typeset.js'], 'KaTeX and the walker behind import()');
  t.end();
});

test('the typesetter reaches every font module only dynamically', t => {
  const { statics, dynamic } = imports('../src/glyphs/fonts.ts');
  t.deepEqual(statics, [], 'the loader imports no font statically');
  t.equal(dynamic.length, 18, 'one import() per font');
  const typeset = imports('../src/typeset.ts').statics;
  t.deepEqual(
    typeset.filter(s => s.startsWith('./glyphs/') && s !== './glyphs/fonts.js'),
    [],
    'typeset.ts imports no font module statically'
  );
  t.end();
});

test('a formula loads only the fonts it uses', async t => {
  const m = await import('../src/typeset.js');
  const before = new Set(m.loadedFonts());
  const r = await createTexTypesetter().typeset('\\mathscr{A}');
  t.notOk(isTexError(r));
  const added = m.loadedFonts().filter(f => !before.has(f));
  t.ok(
    added.every(f => f === 'Script-Regular'),
    `loaded ${added.join(', ') || 'nothing new'}`
  );
  t.ok(m.loadedFonts().includes('Script-Regular'));
  t.notOk(m.loadedFonts().includes('Fraktur-Regular'), 'a font no formula used is not loaded');
});

test('the typesetter is the one the plot accepts', t => {
  // Checked by `tsc -p test` (test:types): plot's interface, D35 X2.
  const accepted: PlotTexTypesetter = createTexTypesetter();
  t.equal(typeof accepted.typeset, 'function');
  t.end();
});
