/**
 * The code on the guide's pages for developers is checked (ticket 2116),
 * so a reader who copies it gets code that still compiles against
 * the library.
 *
 * On each page of `CHECKED_PAGES`, every fenced block that is not a
 * figure is `html` or `javascript`, and:
 *
 * - A whole HTML page (one with `<html`) loads the library through an
 *   import map of the bundle's modules under `LIBRARY_URL`, has one module
 *   script, and has every element its script looks up by id or by tag.
 * - Each module script and each `javascript` block is type-checked as
 *   JavaScript against the built packages' types, under the bundle's names, and the DOM. A
 *   `javascript` block is a fragment of the reader's script: it may use
 *   what `PRELUDE` declares, such as `plot`, a `Plot` already created.
 *
 */
import test from 'tape';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGuidePage, type GuidePage } from '../src/examples/guide.js';
import { LIBRARY_URL, withLibraryUrl } from '../src/guides/library-url.js';
import bundle from '../src/guides/bundle.json';

const DOCS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The pages whose code is checked. */
export const CHECKED_PAGES = ['embed', 'observable'] as const;

/**
 * What a `javascript` fragment may use without declaring it: a plot
 * already created, the `Plot` class, the how-to's `definitions`
 * by element id, and what `attach-a-layer`'s page declares: its
 * layer's options `triangle`, their `positions` and the `layer` handle.
 */
const PRELUDE = `
// The bundle's modules (release/versiera/entries) are these packages.
declare module 'versiera' { export * from '@versiera/plot'; }
declare module 'versiera/extended' { export * from '@versiera/mathlib-extended'; }
declare module 'versiera/tex' { export * from '@versiera/tex'; }
declare module 'versiera/editor' {
  export * from '@versiera/editor';
  export * from '@versiera/plot/editor-support';
}
declare const plot: import('@versiera/plot').Plot;
declare const definitions: Record<string, unknown>;
declare const Plot: typeof import('@versiera/plot').Plot;
declare const triangle: import('@versiera/plot').CustomLayerOptions;
declare const positions: Float32Array;
declare const layer: import('@versiera/plot').AttachedLayer;
`;

/**
 * What a cell on the notebook page may use as well: Notebook Kit's own
 * names, and what the page's other cells declare (ticket 2880).
 */
const NOTEBOOK = `
declare module '${LIBRARY_URL}/esm/plot.js' { export * from '@versiera/plot'; }
declare module '${LIBRARY_URL}/esm/tex.js' { export * from '@versiera/tex'; }
declare const createTexTypesetter: typeof import('@versiera/tex').createTexTypesetter;
declare const Versiera: typeof import('@versiera/plot').Plot;
declare const k: number;
declare const dark: boolean;
declare const invalidation: Promise<void>;
declare function display<T>(value: T): T;
declare function view<T>(input: { value: T }): T;
declare const Inputs: {
  range(extent: [number, number], options?: { label?: string; value?: number; step?: number }): { value: number };
};
declare const Generators: {
  observe<T>(initialize: (notify: (value: T) => T) => (() => void) | void): AsyncGenerator<T>;
};
`;

interface CodeBlock {
  page: string;
  /** 1-based line of the opening fence in the page's file. */
  line: number;
  lang: string;
  code: string;
}

function readPage(slug: string): { text: string; page: GuidePage } {
  const text = readFileSync(join(DOCS_DIR, 'guide', `${slug}.md`), 'utf8');
  return { text, page: loadGuidePage(`guide/${slug}.md`, text) };
}

/** Every fenced block of a page that is not a figure, from the file as written. */
function codeBlocks(slug: string, text: string): CodeBlock[] {
  const lines = withLibraryUrl(text).split('\n');
  const blocks: CodeBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})\s*(\S*)/.exec(lines[i]);
    if (!open) continue;
    let j = i + 1;
    while (j < lines.length && !new RegExp(`^${open[1]}\\s*$`).test(lines[j])) j++;
    if (open[2] !== 'json') {
      blocks.push({
        page: slug,
        line: i + 1,
        lang: open[2],
        code: lines.slice(i + 1, j).join('\n'),
      });
    }
    i = j;
  }
  return blocks;
}

/** The module script of an HTML page, and the line it starts on within the block. */
function moduleScript(html: string): { code: string; offset: number } | null {
  const m = /<script type="module">\n([\s\S]*?)\n\s*<\/script>/.exec(html);
  if (!m) return null;
  const offset = html.slice(0, m.index).split('\n').length;
  return { code: m[1], offset };
}

/** Type-check JavaScript sources; each problem as `file:line: message`. */
function typeCheck(
  sources: { name: string; code: string; line: number }[],
  prelude = PRELUDE
): string[] {
  const dir = join(DOCS_DIR, '.guide-code');
  const files = new Map<string, string>([[join(dir, 'prelude.d.ts'), prelude]]);
  const where = new Map<string, { name: string; line: number }>();
  for (const s of sources) {
    const file = join(dir, `${files.size}.js`);
    files.set(file, s.code);
    where.set(file, s);
  }
  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    moduleDetection: ts.ModuleDetectionKind.Force,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: ['@webgpu/types'],
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = f => files.has(f) || fileExists.call(host, f);
  host.readFile = f => files.get(f) ?? readFile.call(host, f);
  host.getSourceFile = (f, v, ...rest) => {
    const code = files.get(f);
    return code !== undefined
      ? ts.createSourceFile(f, code, v, true)
      : getSourceFile.call(host, f, v, ...rest);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return ts.getPreEmitDiagnostics(program).map(d => {
    const text = ts.flattenDiagnosticMessageText(d.messageText, '\n');
    const at = d.file && where.get(d.file.fileName);
    if (!at || d.start === undefined) return text;
    const { line } = d.file!.getLineAndCharacterOfPosition(d.start);
    return `${at.name}:${at.line + line}: ${text}`;
  });
}

const pages = CHECKED_PAGES.map(slug => ({ slug, ...readPage(slug) }));
const blocks = pages.flatMap(p => codeBlocks(p.slug, p.text));

test('guide code: every block is html or javascript', t => {
  t.ok(blocks.length > 0, 'the pages have code');
  for (const b of blocks) {
    t.ok(['html', 'javascript'].includes(b.lang), `guide/${b.page}.md:${b.line}: \`${b.lang}\``);
  }
  t.end();
});

test('guide code: a whole page loads the published library and finds its elements', t => {
  const whole = blocks.filter(b => b.lang === 'html' && b.code.includes('<html'));
  t.ok(whole.length >= 1, 'the embedding page shows a whole page');
  for (const b of whole) {
    const at = `guide/${b.page}.md:${b.line}`;
    const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(b.code);
    const imports = map ? (JSON.parse(map[1]) as { imports: Record<string, string> }).imports : {};
    t.ok('versiera' in imports, `${at}: the import map has the library`);
    for (const [name, url] of Object.entries(imports)) {
      const target = (bundle.exports as Record<string, string>)[name.replace('versiera', '.')];
      t.equal(url, target?.replace('.', LIBRARY_URL), `${at}: the import map's ${name}`);
    }
    t.equal(b.code.match(/<script type="module">/g)?.length, 1, `${at}: one module script`);
    const script = moduleScript(b.code)?.code ?? '';
    for (const [, id] of script.matchAll(/getElementById\('([^']+)'\)/g)) {
      t.ok(b.code.includes(`id="${id}"`), `${at}: an element with id \`${id}\``);
    }
    for (const [, tag] of script.matchAll(/querySelector\('([a-z]+)'\)/g)) {
      t.equal(b.code.match(new RegExp(`<${tag}[ >]`, 'g'))?.length, 1, `${at}: one \`${tag}\``);
    }
  }
  t.end();
});

test('guide code: every script type-checks against the library', t => {
  const sources: { name: string; code: string; line: number }[] = [];
  for (const b of blocks) {
    const name = `guide/${b.page}.md`;
    if (b.lang === 'javascript') sources.push({ name, code: b.code, line: b.line + 1 });
    const script = b.lang === 'html' ? moduleScript(b.code) : null;
    if (script) sources.push({ name, code: script.code, line: b.line + 1 + script.offset });
  }
  t.ok(sources.length >= 12, `${sources.length} scripts`);
  const cells = sources.filter(s => s.name === 'guide/observable.md');
  const rest = sources.filter(s => !cells.includes(s));
  t.deepEqual(typeCheck(rest), [], 'no type errors');
  t.ok(cells.length >= 5, `${cells.length} notebook cells`);
  t.deepEqual(typeCheck(cells, PRELUDE + NOTEBOOK), [], 'no type errors in a notebook');
  // The check would catch a mistake.
  const wrong = typeCheck([{ name: 'wrong', code: "plot.setValu('k', 1);", line: 1 }]);
  t.equal(wrong.length, 1, 'a misspelled method is an error');
  t.end();
});
