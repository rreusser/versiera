// The walker is pinned to one KaTeX (ticket 0624): it reads KaTeX
// internals, and its glyph tables come from that KaTeX's fonts. Bumping
// `katex` without `npm run glyphs` fails here (and in glyphs.test.ts), and
// the typesetter itself refuses another version rather than draw it.
import test from 'tape';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import katex from 'katex';
import { KATEX_VERSION } from '../src/glyphs/fonts.js';
import { checkVersion } from '../src/typeset.js';

const require = createRequire(import.meta.url);

test('the installed katex is the one the walker and its glyph tables were made for', t => {
  const pkg = JSON.parse(readFileSync(require.resolve('katex/package.json'), 'utf8')) as {
    version: string;
  };
  t.equal(pkg.version, KATEX_VERSION, 'katex/package.json');
  t.equal(katex.version, KATEX_VERSION, 'katex.version');
  const own = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  t.equal(own.dependencies.katex, KATEX_VERSION, 'pinned exactly in package.json');
  t.end();
});

test('another katex version is refused, naming both versions', t => {
  t.doesNotThrow(() => checkVersion());
  t.throws(
    () => checkVersion('0.19.2'),
    new RegExp(`made for KaTeX ${KATEX_VERSION.replace(/\./g, '\\.')} but KaTeX 0\\.19\\.2`)
  );
  t.end();
});
